// The real SQL files on a real Postgres engine: existing data is kept, organisations
// can't see each other, and the agent queue behaves.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, migrate, addUser, asUser, asService, rows } from './harness.mjs';

let db, owner, acme, org1, org2;
const one = async (q, sql, p) => (await rows(q, sql, p))[0];

before(async () => {
  db = await freshDb();
  owner = await addUser(db, 'owner@first.test');
  await migrate(db, { to: 21 });
  // a live single-company install with data
  await db.exec(`
    update bot_settings set company_name = 'First Co';
    insert into leads (name) values ('Old lead');
    insert into do_not_contact (email) values ('stop@x.test');
    insert into opportunities (url, title, dedupe_key) values ('https://a.test/1', 'Old opportunity', 'https://a.test/1');
    insert into app_secrets (name, secret) values ('ai_key', 'first-secret');
  `);
  await migrate(db, { from: 22 });
  await migrate(db, { from: 22 }); // running the new files again changes nothing
  acme = await addUser(db, 'boss@acme.test', { company: 'Acme Drones' }, { plinkmind_company: true }); // created on Settings → Companies
  org1 = (await one(db, 'select id from organizations where is_default')).id;
  org2 = (await one(db, 'select id from organizations where not is_default')).id;
});

test('existing data moves into the first organisation, nothing is lost', async () => {
  assert.equal((await one(db, 'select name from organizations where is_default')).name, 'First Co');
  for (const t of ['leads', 'do_not_contact', 'opportunities', 'app_secrets', 'bot_settings', 'offerings']) {
    // (the second organisation, created afterwards, has its own settings row)
    const r = await one(db, `select count(*)::int n, count(*) filter (where org_id = $1)::int mine from ${t} where org_id <> $2`, [org1, org2]);
    assert.ok(r.n > 0 && r.n === r.mine, `${t}: ${r.mine} of ${r.n}`);
  }
  assert.deepEqual(await one(db, 'select role, org_id from team_members where user_id = $1', [owner]), { role: 'admin', org_id: org1 });
  assert.equal((await one(db, 'select agents_state from organizations where is_default')).agents_state, 'running');
});

test('a company the owner creates gets its own organisation, settings and nine agents; and starts stopped', async () => {
  const o = await one(db, 'select name, agents_state from organizations where id = $1', [org2]);
  assert.deepEqual(o, { name: 'Acme Drones', agents_state: 'stopped' });
  assert.equal((await one(db, 'select role from team_members where user_id = $1', [acme])).role, 'admin');
  assert.equal((await one(db, 'select company_name from bot_settings where org_id = $1', [org2])).company_name, 'Acme Drones');
  assert.equal((await one(db, 'select count(*)::int n from agents where org_id = $1', [org2])).n, 9);
});

test('one organisation cannot read, change or write into another', async () => {
  const TABLES = ['leads', 'opportunities', 'do_not_contact', 'offerings', 'bot_settings', 'conversations', 'team_members', 'organizations', 'agents', 'agent_tasks', 'agent_activity', 'websites', 'business_profiles'];
  await asUser(db, acme, async (q) => {
    for (const t of TABLES) {
      const col = t === 'organizations' ? 'id' : 'org_id';
      assert.equal((await one(q, `select count(*)::int n from ${t} where ${col} = $1`, [org1])).n, 0, `acme can read ${t}`);
    }
    assert.equal((await q.query(`update leads set name = 'hacked' where org_id = $1`, [org1])).affectedRows, 0);
    assert.equal((await q.query(`delete from offerings where org_id = $1`, [org1])).affectedRows, 0);
    await q.query(`insert into leads (name) values ('Acme lead')`); // lands in the own organisation by default
    assert.equal((await one(q, 'select org_id from leads')).org_id, org2);
  });
  await assert.rejects(asUser(db, acme, (q) => q.query(`insert into leads (name, org_id) values ('planted', $1)`, [org1])), /row-level security/);
  await assert.rejects(asUser(db, acme, (q) => q.query(`update leads set org_id = $1`, [org1])), /row-level security/);
  await assert.rejects(asUser(db, acme, (q) => q.query(`select * from app_secrets`)), /permission denied/);
  await assert.rejects(asUser(db, acme, (q) => q.query(`update organizations set is_default = true`)), /permission denied/);
  await assert.rejects(asUser(db, acme, (q) => q.query(`insert into org_invites (email, org_id) values ('x@y.test', $1)`, [org1])), /permission denied/);
  assert.equal((await one(db, `select name from leads where org_id = $1`, [org1])).name, 'Old lead');
});

test('no policy is open to every signed-in user', async () => {
  const open = await rows(db, `select tablename, policyname from pg_policies where schemaname = 'public' and (qual = 'true' or with_check = 'true')`);
  assert.deepEqual(open, []);
  const noRls = await rows(db, `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
  assert.deepEqual(noRls, []);
});

test('with two organisations, a row saved without an organisation is refused', async () => {
  await assert.rejects(asService(db, (q) => q.query(`insert into leads (name) values ('orphan')`)), /null value in column "org_id"/);
});

test('the same opportunity and blocked address can exist once per organisation', async () => {
  await db.query(`insert into opportunities (org_id, url, title, dedupe_key) values ($1, 'https://a.test/1', 'Same', 'https://a.test/1')`, [org2]);
  await assert.rejects(db.query(`insert into opportunities (org_id, url, title, dedupe_key) values ($1, 'https://a.test/1', 'Dup', 'https://a.test/1')`, [org2]), /duplicate/);
  await db.query(`insert into do_not_contact (org_id, email) values ($1, 'stop@x.test')`, [org2]);
});

test('old SQL files refuse to run again', async () => {
  for (const n of [1, 3, 5, 7, 8, 20]) await assert.rejects(migrate(db, { from: n, to: n }), /before organisations/);
});

test('an invitation only counts for a few minutes', async () => {
  await db.query(`insert into org_invites (email, org_id, role) values ('fresh@acme.test', $1, 'rep'), ('stale@acme.test', $1, 'rep')`, [org2]);
  await db.query(`update org_invites set created_at = now() - interval '1 hour' where email = 'stale@acme.test'`);
  const fresh = await addUser(db, 'fresh@acme.test');
  const stale = await addUser(db, 'stale@acme.test');
  assert.equal((await one(db, 'select org_id from team_members where user_id = $1', [fresh])).org_id, org2);
  assert.equal(await one(db, 'select org_id from team_members where user_id = $1', [stale]), undefined); // too late: no organisation at all
});

test('queue: planned only for running organisations, each task claimed once, one per agent (and one per shared function)', async () => {
  assert.equal((await one(db, 'select plan_agent_tasks() n')).n, 9);
  assert.equal((await one(db, 'select plan_agent_tasks() n')).n, 0);
  assert.equal((await one(db, 'select count(*)::int n from agent_tasks where org_id = $1', [org2])).n, 0);
  const a = await rows(db, `select id, agent, kind from claim_agent_tasks(10, 'w1')`);
  const b = await rows(db, `select id from claim_agent_tasks(10, 'w2')`);
  // Web Scout + Opportunity Finder share "finder", Sales Rep + Lead Qualification share "autopilot":
  // one of each pair runs, its partner waits (two heavy runs in one Supabase worker were stopped together)
  assert.equal(a.length, 7);
  assert.equal(b.length, 0);
  assert.equal(new Set(a.map((t) => t.agent)).size, 7);
  assert.equal(a.filter((t) => ['web_scout', 'opportunity_finder'].includes(t.agent)).length, 1);
  assert.equal(a.filter((t) => ['sales_rep', 'lead_qualifier'].includes(t.agent)).length, 1);
  assert.equal((await one(db, `select count(*)::int n from agents where org_id = $1 and status = 'working'`, [org1])).n, 7);
  // the partner is not charged an attempt while it waits
  assert.equal((await one(db, `select count(*)::int n from agent_tasks where status = 'queued' and attempts = 0`)).n, 2);
});

test('queue: success, waiting, retry with back-off, final failure, recovery', async () => {
  // start from the same point whichever partner was claimed first
  await db.query(`update agent_tasks set status = 'queued', attempts = 0, locked_at = null, started_at = null where status = 'running' and kind in ('scout_companies', 'qualify_leads')`);
  await db.query(`update agent_tasks set status = 'running', attempts = 1, locked_at = now(), started_at = now() where status = 'queued' and kind in ('scan_sources', 'outreach')`);
  const t = Object.fromEntries((await rows(db, `select id, kind from agent_tasks where status = 'running'`)).map((x) => [x.kind, x.id]));
  const agent = (k) => one(db, `select status, leads_found, tasks_completed, tasks_failed, waiting_for, last_error from agents where org_id = $1 and kind = $2`, [org1, k]);

  await db.query(`select finish_agent_task($1, true, $2)`, [t.scan_sources, JSON.stringify({ summary: 'Found 3 new opportunities', leads_found: 3 })]);
  assert.deepEqual(await agent('opportunity_finder'), { status: 'active', leads_found: 3, tasks_completed: 1, tasks_failed: 0, waiting_for: null, last_error: null });
  assert.equal((await one(db, `select finish_agent_task($1, true, '{}') ok`, [t.scan_sources])).ok, false, 'a finished task cannot be finished again');

  await db.query(`select finish_agent_task($1, true, $2)`, [t.outreach, JSON.stringify({ waiting: 'Emailing is switched off' })]);
  assert.equal((await agent('sales_rep')).status, 'waiting');

  // the partners are picked up once the first of each pair is done
  const next = await rows(db, `select kind from claim_agent_tasks(10, 'w')`);
  assert.deepEqual(next.map((x) => x.kind).sort(), ['qualify_leads', 'scout_companies']);
  t.scout_companies = (await one(db, `select id from agent_tasks where kind = 'scout_companies'`)).id;

  // fails three times → failed, agent shows the error
  for (let i = 1; i <= 3; i++) {
    await db.query(`select finish_agent_task($1, false, null, 'boom')`, [t.scout_companies]);
    const row = await one(db, `select status, attempts, run_after > now() later from agent_tasks where id = $1`, [t.scout_companies]);
    if (i < 3) {
      assert.deepEqual(row, { status: 'queued', attempts: i, later: true });
      await db.query(`update agent_tasks set run_after = now() where id = $1`, [t.scout_companies]);
      assert.equal((await rows(db, `select id from claim_agent_tasks(10, 'w')`)).length, 1);
    } else assert.equal(row.status, 'failed');
  }
  const scout = await agent('web_scout');
  assert.equal(scout.status, 'error');
  assert.equal(scout.last_error, 'boom');
  assert.equal(scout.tasks_failed, 1);

  // a worker that went silent is taken back and retried
  await db.query(`update agent_tasks set locked_at = now() - interval '20 minutes' where id = $1`, [t.reminders]);
  assert.equal((await one(db, 'select recover_agent_tasks(10) n')).n, 1);
  assert.equal((await one(db, `select status from agent_tasks where id = $1`, [t.reminders])).status, 'queued');
  assert.equal((await one(db, `select status from agent_runs where task_id = $1`, [t.reminders])).status, 'timed_out');
  assert.match((await one(db, `select error from agent_tasks where id = $1`, [t.reminders])).error, /Supabase time, CPU or memory limit/);
  assert.equal((await one(db, `select count(*)::int n from agent_activity where level = 'error'`)).n, 1);
});

test('start, pause, stop: admins only, and they really gate the queue', async () => {
  const rep = await addUser(db, 'rep2@acme.test');
  await db.query(`insert into team_members (user_id, email, role, org_id) values ($1, 'rep2@acme.test', 'rep', $2)`, [rep, org2]);
  await assert.rejects(asUser(db, rep, (q) => q.query(`select set_agents_state('running')`)), /Only an admin/);
  await assert.rejects(asUser(db, acme, (q) => q.query(`select claim_agent_tasks(1, 'x')`)), /permission denied/);
  await assert.rejects(asUser(db, acme, (q) => q.query(`update agents set leads_found = 999`)), /permission denied/);
  await assert.rejects(asUser(db, acme, (q) => q.query(`select request_agent_task('outreach')`)), /Start the agents first/);

  // reading the website works while stopped (it is part of setting up)
  await asUser(db, acme, (q) => q.query(`select request_agent_task('analyze_website', '{"url":"acme.example.com"}')`));
  assert.equal((await one(db, `select url from websites where org_id = $1`, [org2])).url, 'https://acme.example.com');
  await assert.rejects(asUser(db, acme, (q) => q.query(`select request_agent_task('analyze_website', '{"url":"http://localhost/x y"}')`)), /Enter your website address/);
  assert.deepEqual((await rows(db, `select kind from claim_agent_tasks(10, 'w', $1)`, [org2])).map((x) => x.kind), ['analyze_website']);

  await asUser(db, acme, (q) => q.query(`select set_agents_state('running')`));
  assert.equal((await one(db, `select count(*)::int n from agent_tasks where org_id = $1 and status = 'queued'`, [org2])).n, 8);
  await asUser(db, acme, (q) => q.query(`select set_agents_state('paused')`));
  assert.equal((await rows(db, `select id from claim_agent_tasks(10, 'w', $1)`, [org2])).length, 0, 'paused organisation got work');
  await asUser(db, acme, (q) => q.query(`select set_agents_state('stopped')`));
  assert.equal((await one(db, `select count(*)::int n from agent_tasks where org_id = $1 and status = 'queued'`, [org2])).n, 0);
  assert.equal((await one(db, `select count(*)::int n from agent_tasks where org_id = $1 and status = 'cancelled'`, [org2])).n, 8);
});

test('025: old opportunities get a contact status, web searches are allowed; 035: small frequent finder runs', async () => {
  const st = await rows(db, `select title, contact_status from opportunities where title = 'Old opportunity'`);
  assert.equal(st[0].contact_status, 'pending'); // saved without a contact → to be looked up
  await db.query(`insert into opportunity_sources (org_id, name, kind, query) values ($1, 'Web', 'websearch', 'vr lab tender')`, [org1]);
  await assert.rejects(db.query(`update bot_settings set target_market = 'mars' where org_id = $1`, [org1]), /target_market/);
  await db.query(`update bot_settings set target_market = 'worldwide' where org_id = $1`, [org1]);
  assert.equal((await one(db, `select agent_default_minutes('opportunity_finder') as m`)).m, 20);
  assert.equal((await one(db, `select agent_default_minutes('web_scout') as m`)).m, 30);
});

test('026: manager and assistant tasks queue for their agents; reports are private to the organisation', async () => {
  assert.equal((await one(db, `select agent_for_task('manage') a`)).a, 'sales_manager');
  assert.equal((await one(db, `select agent_for_task('daily_brief') a`)).a, 'assistant');
  await db.query(`insert into agent_reports (org_id, agent, title) values ($1, 'sales_manager', 'Org 1 list')`, [org1]);
  await asUser(db, acme, async (q) => { assert.equal((await q.query(`select count(*)::int n from agent_reports`)).rows[0].n, 0); });
  await assert.rejects(db.query(`update bot_settings set brief_time = '25:00' where org_id = $1`, [org1]), /brief_time/);
});

test('a new installation: supabase/install.sql builds the whole database in one run', async () => {
  const { readFileSync } = await import('node:fs');
  const fresh = await freshDb();
  await fresh.exec(readFileSync(new URL('../../supabase/install.sql', import.meta.url), 'utf8'));
  const n = async (sql) => (await fresh.query(sql)).rows[0].n;
  assert.ok(await n(`select count(*)::int n from pg_proc where proname in ('claim_agent_tasks', 'plinkmind_schedule', 'clear_org_data', 'agent_group')`) === 4);
  // the first sign-up gets an organisation, nine agents and settings in its own name
  const u = await addUser(fresh, 'owner@client.test', { company: 'SunGrid Solar' });
  const org = (await fresh.query('select org_id from team_members where user_id = $1', [u])).rows[0].org_id;
  assert.equal(await n(`select count(*)::int n from agents where org_id = '${org}'`), 9);
  assert.equal((await fresh.query(`select company_name from bot_settings where org_id = $1`, [org])).rows[0].company_name, 'SunGrid Solar');
});
