import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { tenantClient, runAsOrg, currentOrgId, orgScratch, TENANT_TABLES, GLOBAL_TABLES, runForOrgs } from '../supabase/functions/_shared/tenant.ts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

// a stand-in for the Supabase client that records what was asked of it
function fakeClient(orgs = [A, B]) {
  const calls = [];
  const builder = (table) => {
    const c = { table, op: null, values: null, opts: null, filters: [] };
    calls.push(c);
    const chain = {
      eq: (k, v) => { c.filters.push([k, v]); return chain; },
      is: (k, v) => { c.filters.push([k, `is ${v}`]); return chain; },
      order: () => chain,
      then: (res) => res({ data: table === 'organizations' ? orgs.map((id) => ({ id })) : [], error: null }),
    };
    return {
      select: () => { c.op = 'select'; return chain; },
      insert: (v, o) => { c.op = 'insert'; c.values = v; c.opts = o; return chain; },
      upsert: (v, o) => { c.op = 'upsert'; c.values = v; c.opts = o; return chain; },
      update: (v) => { c.op = 'update'; c.values = v; return chain; },
      delete: () => { c.op = 'delete'; return chain; },
    };
  };
  return { calls, from: builder, rpc: (fn, args) => { calls.push({ rpc: fn, args }); return Promise.resolve({ data: null, error: null }); }, auth: { tag: 'auth' } };
}

test('outside an organisation, organisation tables cannot be touched at all', () => {
  const db = tenantClient(fakeClient());
  assert.throws(() => db.from('leads'), /No organisation in context/);
  assert.throws(() => db.from('not_a_table'), /not listed in tenant\.ts/);
  assert.doesNotThrow(() => db.from('team_members'));
  assert.equal(currentOrgId(), null);
});

test('reads, updates and deletes are limited to the organisation; inserts are stamped with it', async () => {
  const raw = fakeClient();
  const db = tenantClient(raw);
  await runAsOrg(A, async () => {
    db.from('leads').select('*').eq('id', 'x');
    db.from('leads').insert({ name: 'n', org_id: B });            // a wrong org_id is overwritten
    db.from('leads').insert([{ name: 'a' }, { name: 'b' }]);
    db.from('leads').update({ name: 'z', org_id: B }).eq('id', 'x'); // a row can't be moved
    db.from('leads').delete().eq('id', 'x');
  });
  const [sel, ins, many, upd, del] = raw.calls;
  assert.deepEqual(sel.filters, [['org_id', A], ['id', 'x']]);
  assert.equal(ins.values.org_id, A);
  assert.deepEqual(many.values.map((r) => r.org_id), [A, A]);
  assert.deepEqual(upd.values, { name: 'z' });
  assert.deepEqual(upd.filters[0], ['org_id', A]);
  assert.deepEqual(del.filters[0], ['org_id', A]);
});

test('"only once" rules become "only once per organisation"', async () => {
  const raw = fakeClient();
  const db = tenantClient(raw);
  await runAsOrg(A, async () => {
    db.from('opportunities').upsert([{ dedupe_key: 'k' }], { onConflict: 'dedupe_key', ignoreDuplicates: true });
    db.from('app_secrets').upsert({ name: 'ai_key', secret: 's' });
    db.from('seen_items').upsert({ key: 'k' }, { onConflict: 'org_id,key' });
  });
  assert.deepEqual(raw.calls[0].opts, { onConflict: 'org_id,dedupe_key', ignoreDuplicates: true });
  assert.equal(raw.calls[1].values.org_id, A);
  assert.equal(raw.calls[2].opts.onConflict, 'org_id,key');
});

test('two organisations working at the same moment never mix', async () => {
  const raw = fakeClient();
  const db = tenantClient(raw);
  const work = (org, ms) => runAsOrg(org, async () => {
    orgScratch('n', () => ({ org })).org = org;
    await new Promise((r) => setTimeout(r, ms));
    db.from('leads').insert({ name: org });
    return [currentOrgId(), orgScratch('n', () => ({ org: 'fresh' })).org];
  });
  const [a, b] = await Promise.all([work(A, 20), work(B, 5)]);
  assert.deepEqual(a, [A, A]);
  assert.deepEqual(b, [B, B]);
  for (const c of raw.calls) assert.equal(c.values.org_id, c.values.name);
  await assert.rejects(runAsOrg('not-a-uuid', async () => 1), /not an organisation id/);
});

test('reports called by the functions get the organisation; other database functions are untouched', async () => {
  const raw = fakeClient();
  const db = tenantClient(raw);
  await runAsOrg(B, async () => { await db.rpc('source_scoreboard', { since: 'x' }); await db.rpc('rate_hit', { p_bucket: 'b' }); });
  assert.deepEqual(raw.calls[0].args, { since: 'x', p_org: B });
  assert.deepEqual(raw.calls[1].args, { p_bucket: 'b' });
  assert.equal(db.auth.tag, 'auth');
  assert.equal(db.unscoped, raw);
});

test('a schedule call runs every organisation; one failing does not stop the next', async () => {
  const raw = fakeClient();
  const seen = [];
  const out = await runForOrgs(raw, undefined, async () => { seen.push(currentOrgId()); if (currentOrgId() === A) throw new Error('A broke'); return 'ok'; });
  assert.deepEqual(seen, [A, B]);
  // disabled companies are never run (their bot and searches stop)
  assert.deepEqual(raw.calls.find((c) => c.table === 'organizations').filters, [['disabled_at', 'is null']]);
  assert.equal(out.organisations[0].error, 'A broke');
  assert.equal(out.organisations[1].result, 'ok');
  assert.equal(await runForOrgs(raw, B, async () => currentOrgId()), B);
  await assert.rejects(runForOrgs(raw, 'x', async () => 1), /not valid/);
});

test('every table the functions use is classified, and every table with org_id is in the list', () => {
  const dir = new URL('../supabase/functions/', import.meta.url);
  const used = new Set();
  for (const fn of readdirSync(dir)) {
    for (const f of readdirSync(new URL(`${fn}/`, dir)).filter((x) => x.endsWith('.ts'))) {
      for (const m of readFileSync(new URL(`${fn}/${f}`, dir), 'utf8').matchAll(/\.from\("([a-z_]+)"\)/g)) used.add(m[1]);
    }
  }
  const unknown = [...used].filter((t) => !TENANT_TABLES.has(t) && !GLOBAL_TABLES.has(t));
  assert.deepEqual(unknown, []);
  const sql = ['022_organizations.sql', '023_agents.sql', '026_manager_assistant.sql', '031_gmail_bot.sql'].map((f) => readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8')).join('\n');
  for (const t of TENANT_TABLES) assert.ok(new RegExp(`'${t}'|create table if not exists ${t} `).test(sql), `${t} is not given an org_id in 022/023/026/031`);
});
