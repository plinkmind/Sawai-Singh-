// End-to-end check: real Postgres + real PostgREST + the five edge functions under Deno.
// Not part of "npm run check" (it needs binaries). Run:
//   PG_MODULE=/path/to/node_modules/embedded-postgres/dist/index.js POSTGREST=/path/to/postgrest DENO=/path/to/deno node tests/e2e/run.mjs
// A tiny gateway stands in for Supabase: /rest/v1 → PostgREST, /auth/v1 → a fake login service, /functions/v1/<name> → Deno.
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, cpSync, writeFileSync, readdirSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { default: EmbeddedPostgres } = await import(process.env.PG_MODULE);
const PGPORT = 54329, RESTPORT = 54330, GATE = 54300;
const FN_PORTS = { chat: 54311, finder: 54312, notify: 54313, autopilot: 54314, orchestrator: 54315 };
const JWT_SECRET = 'e2e-secret-e2e-secret-e2e-secret-1234';
const CRON = 'cron-e2e';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (payload) => { const h = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`; return `${h}.${crypto.createHmac('sha256', JWT_SECRET).update(h).digest('base64url')}`; };
const SERVICE_KEY = jwt({ role: 'service_role', exp: 4102444800 });
const kids = [];
const tmp = mkdtempSync(join(tmpdir(), 'pm-e2e-'));
chmodSync(tmp, 0o777); // Postgres refuses to run as root; its own user must reach the folder

const pg = new EmbeddedPostgres({ databaseDir: join(tmp, 'pg'), user: 'postgres', password: 'pw', port: PGPORT, persistent: false, createPostgresUser: process.getuid?.() === 0, onLog: () => {}, onError: () => {} });
await pg.initialise(); await pg.start(); await pg.createDatabase('app');
const env = { ...process.env, PGPASSWORD: 'pw' };
const psql = (sql) => execFileSync('psql', ['-h', '127.0.0.1', '-p', String(PGPORT), '-U', 'postgres', '-d', 'app', '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', sql], { env }).toString().trim();
const psqlFile = (f) => execFileSync('psql', ['-h', '127.0.0.1', '-p', String(PGPORT), '-U', 'postgres', '-d', 'app', '-v', 'ON_ERROR_STOP=1', '-q', '-f', f], { env, stdio: ['ignore', 'ignore', 'pipe'] });

psql(`create extension if not exists pgcrypto;
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create role authenticator login password 'pw' noinherit; grant anon, authenticated, service_role to authenticator;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, raw_user_meta_data jsonb not null default '{}', raw_app_meta_data jsonb not null default '{}', created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::json->>'sub','')::uuid $$;
  grant usage on schema public, auth to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  create publication supabase_realtime;
  insert into auth.users (email) values ('owner@first.test');`);
for (const f of readdirSync(join(ROOT, 'supabase/migrations')).sort()) {
  psqlFile(join(ROOT, 'supabase/migrations', f));
}
psql(`insert into auth.users (email, raw_user_meta_data, raw_app_meta_data) values ('boss@acme.test', '{"company":"Acme Drones"}', '{"plinkmind_company":"true"}')`);
const OWNER = psql(`select id from auth.users where email='owner@first.test'`);
const ACME_USER = psql(`select id from auth.users where email='boss@acme.test'`);
const ORG1 = psql(`select id from organizations where is_default`);
const ORG2 = psql(`select id from organizations where not is_default`);
const KEY2 = psql(`select public_key from organizations where id='${ORG2}'`);
const TOKENS = { 'tok-owner': { id: OWNER, email: 'owner@first.test' }, 'tok-acme': { id: ACME_USER, email: 'boss@acme.test' } };

writeFileSync(join(tmp, 'postgrest.conf'), `db-uri = "postgres://authenticator:pw@127.0.0.1:${PGPORT}/app"\ndb-schemas = "public"\ndb-anon-role = "anon"\njwt-secret = "${JWT_SECRET}"\nserver-port = ${RESTPORT}\n`);
kids.push(spawn(process.env.POSTGREST, [join(tmp, 'postgrest.conf')], { stdio: 'ignore' }));

// functions run from a clean copy (so Deno doesn't pick up the repo's package.json)
cpSync(join(ROOT, 'supabase/functions'), join(tmp, 'functions'), { recursive: true });
const fnLogs = {};
for (const [name, port] of Object.entries(FN_PORTS)) {
  const k = spawn(process.env.DENO, ['run', '-A', '--quiet', join(tmp, 'functions', name, 'index.ts')], {
    env: { ...process.env, DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${port}`, SUPABASE_URL: `http://127.0.0.1:${GATE}`, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY, CRON_SECRET: CRON, NO_COLOR: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  fnLogs[name] = '';
  k.stdout.on('data', (d) => { fnLogs[name] += d; }); k.stderr.on('data', (d) => { fnLogs[name] += d; });
  kids.push(k);
}

const pipe = (req, res, port, path) => {
  const p = http.request({ host: '127.0.0.1', port, path, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${port}` } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  p.on('error', (e) => { res.writeHead(502); res.end(String(e)); });
  req.pipe(p);
};
const gateway = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/rest/v1')) return pipe(req, res, RESTPORT, req.url.slice('/rest/v1'.length) || '/');
  const fn = u.pathname.match(/^\/functions\/v1\/(\w+)/)?.[1];
  if (fn && FN_PORTS[fn]) return pipe(req, res, FN_PORTS[fn], '/' + u.search);
  if (u.pathname === '/auth/v1/user') {
    const t = TOKENS[(req.headers.authorization ?? '').replace(/^Bearer /, '')];
    res.writeHead(t ? 200 : 401, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(t ?? { message: 'bad token' }));
  }
  if (u.pathname === '/auth/v1/invite') {
    let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
      const email = JSON.parse(b).email;
      const id = psql(`insert into auth.users (email) values ('${email}') returning id`).split('\n')[0];
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id, email }));
    });
    return;
  }
  res.writeHead(404); res.end('no');
}).listen(GATE);

const call = async (fn, body, { token, cron, query = '' } = {}) => {
  const res = await fetch(`http://127.0.0.1:${GATE}/functions/v1/${fn}${query}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(cron ? { 'x-cron-secret': CRON } : {}) }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const waitUp = async () => {
  for (let i = 0; i < 240; i++) {
    try {
      const ok = await Promise.all([fetch(`http://127.0.0.1:${RESTPORT}/`), ...Object.values(FN_PORTS).map((p) => fetch(`http://127.0.0.1:${p}/`, { method: 'OPTIONS' }))]);
      if (ok.every((r) => r.status < 500)) return;
    } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('services did not start:\n' + JSON.stringify(fnLogs, null, 1));
};

let failed = false;
const step = async (name, fn) => { try { await fn(); console.log('ok   ', name); } catch (e) { failed = true; console.log('FAIL ', name, '\n     ', e.message); } };
try {
  await waitUp();

  await step('requests without a login or secret are refused', async () => {
    for (const fn of ['finder', 'notify', 'autopilot', 'orchestrator']) assert.equal((await call(fn, { action: 'run' })).status, 401, fn);
    assert.equal((await call('finder', { action: 'task', task_id: crypto.randomUUID() }, { token: 'tok-acme' })).status >= 400, true);
  });

  await step('chat widget: no key → first organisation, key → that organisation, wrong key → nothing', async () => {
    assert.equal((await call('chat', { action: 'init', visitor_id: 'visitor-aaaa-1111' })).status, 200);
    assert.equal((await call('chat', { action: 'init', visitor_id: 'visitor-bbbb-2222', org: KEY2 })).status, 200);
    assert.equal((await call('chat', { action: 'send', visitor_id: 'visitor-bbbb-2222', org: KEY2, message: 'Hello, my email is buyer@corp.test' })).status, 200);
    assert.equal((await call('chat', { action: 'init', visitor_id: 'visitor-cccc-3333', org: 'deadbeefdeadbeefdeadbeef' })).status, 404);
    assert.equal(psql(`select count(*) from conversations where org_id='${ORG1}'`), '1');
    assert.equal(psql(`select count(*) from conversations where org_id='${ORG2}'`), '1');
    assert.equal(psql(`select count(*) from messages where org_id='${ORG2}' and role='visitor'`), '1');
    assert.equal(psql(`select count(*) from messages m join conversations c on c.id=m.conversation_id where m.org_id<>c.org_id`), '0');
  });

  await step('a member only reaches their own organisation through the functions', async () => {
    const r = await call('finder', { action: 'save_post', url: 'https://example.org/post/1', title: 'Need drone survey vendor', text: 'We are looking for a drone survey vendor, contact buyer@corp.test' }, { token: 'tok-acme' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(psql(`select count(*) from opportunities where org_id='${ORG2}'`), '1');
    assert.equal(psql(`select count(*) from opportunities where org_id='${ORG1}'`), '0');
    // the same address saved by the other organisation is its own row (dedupe is per organisation)
    const r2 = await call('finder', { action: 'save_post', url: 'https://example.org/post/1', title: 'Need drone survey vendor', text: 'We are looking for a drone survey vendor' }, { token: 'tok-owner' });
    assert.equal(r2.status, 200, JSON.stringify(r2.body));
    assert.equal(r2.body.already, undefined);
    assert.equal(psql(`select count(*) from opportunities`), '2');
    const s = await call('autopilot', { action: 'save_secret', name: 'serper_key', value: 'k-acme' }, { token: 'tok-acme' });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal(psql(`select org_id from app_secrets`), ORG2);
    assert.equal(psql(`select has_secret->>'serper_key' from bot_settings where org_id='${ORG1}'`), '');
  });

  await step('invitation joins the inviter\'s organisation', async () => {
    const r = await call('notify', { action: 'invite_member', email: 'rep@acme.test', role: 'rep', name: 'Rep' }, { token: 'tok-acme' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(psql(`select org_id || ' ' || role from team_members where email='rep@acme.test'`), `${ORG2} rep`);
    assert.equal(psql(`select count(*) from organizations`), '2');
    assert.equal(psql(`select count(*) from org_invites`), '0');
    const again = await call('notify', { action: 'invite_member', email: 'rep@acme.test' }, { token: 'tok-owner' });
    assert.equal(again.status, 400);
  });

  await step('orchestrator tick: plans, hands out and finishes every agent task for the running organisation only', async () => {
    const r = await call('orchestrator', { action: 'tick' }, { cron: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const settle = async () => { for (let i = 0; i < 240 && psql(`select count(*) from agent_tasks where status='running'`) !== '0'; i++) await new Promise((x) => setTimeout(x, 500)); };
    // nine agents; Web Scout + Opportunity Finder share "finder" and Sales Rep + Lead Qualification share
    // "autopilot", so one of each pair waits for the next round (029_one_at_a_time.sql)
    assert.equal(r.body.planned, 9);
    assert.equal(r.body.started.length, 7, JSON.stringify(r.body.started));
    const kinds1 = r.body.started.map((x) => x.kind);
    assert.equal(kinds1.filter((k) => ['scan_sources', 'scout_companies'].includes(k)).length, 1, 'both finder agents started together');
    assert.equal(kinds1.filter((k) => ['outreach', 'qualify_leads'].includes(k)).length, 1, 'both autopilot agents started together');
    await settle();
    const r2 = await call('orchestrator', { action: 'tick' }, { cron: true });
    assert.equal(r2.body.planned, 0);
    assert.deepEqual(r2.body.started.map((x) => x.kind).sort(), ['outreach', 'qualify_leads', 'scan_sources', 'scout_companies'].filter((k) => !kinds1.includes(k)).sort());
    await settle();
    console.log(psql(`select agent || ' | ' || kind || ' | ' || status || ' | attempts ' || attempts || ' | ' || coalesce(left(error,70), left(result::text,90),'') from agent_tasks order by agent`).replace(/^/gm, '        '));
    assert.equal(psql(`select count(*) from agent_tasks where org_id='${ORG2}'`), '0', 'stopped organisation got tasks');
    assert.equal(psql(`select count(*) from agent_tasks where status='running'`), '0');
    assert.equal(psql(`select count(*) from agent_tasks where status='done' and kind in ('reminders','qualify_leads','outreach','scout_companies','manage','daily_brief','health_check')`), '7');
    // the finder reads the open web, which this test machine can't reach: it must still finish and report, not hang
    assert.match(psql(`select status from agent_tasks where kind='scan_sources'`), /^(done|queued|failed)$/);
    assert.equal(psql(`select status from agents where org_id='${ORG1}' and kind='sales_rep'`), 'waiting');
    assert.match(psql(`select waiting_for from agents where org_id='${ORG1}' and kind='sales_rep'`), /switched off/);
    assert.equal(psql(`select count(*) from agent_runs where status='running'`), '0');
    const again = await call('orchestrator', { action: 'tick' }, { cron: true });
    assert.equal(again.body.planned, 0, 'nothing is due straight after');
  });

  await step('start for the second organisation: admin RPC + kick; a task cannot be run twice', async () => {
    const rest = (path, token, body) => fetch(`http://127.0.0.1:${GATE}/rest/v1/rpc/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt({ role: 'authenticated', sub: token, exp: 4102444800 })}` }, body: JSON.stringify(body) });
    assert.equal((await rest('set_agents_state', ACME_USER, { p_state: 'running' })).status, 200);
    assert.equal((await rest('claim_agent_tasks', ACME_USER, {})).status >= 400, true, 'a member could claim tasks');
    const k = await call('orchestrator', { action: 'kick' }, { token: 'tok-acme' });
    assert.equal(k.status, 200, JSON.stringify(k.body));
    assert.equal(k.body.started.length, 7);
    assert.equal(k.body.started.every((s) => psql(`select org_id from agent_tasks where id='${s.task}'`) === ORG2), true);
    for (let i = 0; i < 120 && psql(`select count(*) from agent_tasks where status='running'`) !== '0'; i++) await new Promise((x) => setTimeout(x, 500));
    const done = psql(`select id from agent_tasks where status='done' limit 1`);
    assert.equal((await call('notify', { action: 'task', task_id: done }, { cron: true })).status, 409);
    console.log(psql(`select agent || ' | ' || level || ' | ' || message from agent_activity where org_id='${ORG2}' order by id`).replace(/^/gm, '        '));
  });

  await step('feedback: a company sends it, only the owner reads it all and answers, the company sees the answer', async () => {
    const sent = await call('notify', { action: 'send_feedback', kind: 'problem', message: 'The export button does nothing', page: '/opportunities', rating: 3 }, { token: 'tok-acme' });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal(psql(`select org_id || '|' || kind || '|' || status from feedback`), `${ORG2}|problem|new`);
    // the owner gets an alert in their own dashboard (email needs a Brevo key, which this machine has not)
    assert.equal(psql(`select count(*) from alerts where org_id='${ORG1}' and title='Problem from Acme Drones'`), '1');
    assert.equal((await call('notify', { action: 'send_feedback', kind: 'spam', message: 'x' }, { token: 'tok-acme' })).status, 400);
    // a customer can't read everyone's feedback or answer it
    assert.equal((await call('notify', { action: 'owner_feedback' }, { token: 'tok-acme' })).status, 403);
    const list = await call('notify', { action: 'owner_feedback' }, { token: 'tok-owner' });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.equal(list.body.feedback[0].company, 'Acme Drones');
    const id = list.body.feedback[0].id;
    const ans = await call('notify', { action: 'owner_feedback_update', id, reply: 'Fixed in today\'s update, thanks!', status: 'done' }, { token: 'tok-owner' });
    assert.equal(ans.status, 200, JSON.stringify(ans.body));
    assert.equal(psql(`select count(*) from alerts where org_id='${ORG2}' and title='PlinkMind answered your feedback'`), '1');
    // through the database API: Acme reads its own feedback and the answer; it can't write directly
    const read = (sub) => fetch(`http://127.0.0.1:${GATE}/rest/v1/feedback?select=reply,status`, { headers: { authorization: `Bearer ${jwt({ role: 'authenticated', sub, exp: 4102444800 })}` } }).then((r) => r.json());
    assert.deepEqual(await read(ACME_USER), [{ reply: "Fixed in today's update, thanks!", status: 'done' }]);
    const direct = await fetch(`http://127.0.0.1:${GATE}/rest/v1/feedback`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt({ role: 'authenticated', sub: ACME_USER, exp: 4102444800 })}` }, body: JSON.stringify({ org_id: ORG1, kind: 'idea', message: 'sneaky' }) });
    assert.equal(direct.status >= 400, true, 'a member wrote feedback directly');
  });

  await step('new company: works with the owner\'s AI, starts by itself after setup, owner controls the AI', async () => {
    psql(`update bot_settings set ai_base_url='https://owner-ai.invalid/v1', ai_model='owner-model' where org_id='${ORG1}'`);
    const t = await call('autopilot', { action: 'test_ai' }, { token: 'tok-acme' });
    assert.doesNotMatch(JSON.stringify(t.body), /owner-ai|owner-model/);
    assert.match(JSON.stringify(t.body), /PlinkMind's AI did not answer/);
    assert.equal(psql(`select calls from ai_usage where org_id='${ORG2}'`), '1');
    // a wrong Brevo key is refused and nothing is saved
    assert.equal((await call('autopilot', { action: 'setup_brevo', key: 'short', sender_email: 'a@acme.test' }, { token: 'tok-acme' })).status, 400);
    assert.equal(psql(`select count(*) from app_secrets where org_id='${ORG2}' and name='brevo_key'`), '0');
    // setup complete → the next check-in starts it
    psql(`update organizations set agents_state='stopped', agents_state_at=null where id='${ORG2}'; update org_plans set auto_started_at=null where org_id='${ORG2}';
      delete from websites where org_id='${ORG2}'; insert into websites (org_id, url, status) values ('${ORG2}', 'https://acme.invalid', 'ready');
      insert into offerings (org_id, name) values ('${ORG2}', 'Drone survey'); update bot_settings set sender_email='sales@acme.test' where org_id='${ORG2}';
      insert into app_secrets (org_id, name, secret) values ('${ORG2}', 'brevo_key', 'xkeysib-e2e')`);
    const k = await call('orchestrator', { action: 'kick' }, { token: 'tok-acme' });
    assert.equal(k.status, 200, JSON.stringify(k.body));
    assert.equal(psql(`select agents_state from organizations where id='${ORG2}'`), 'running');
    assert.equal(psql(`select autopilot_on from bot_settings where org_id='${ORG2}'`), 't');
    // the owner sees it and switches the shared AI off; the company can't do that itself
    const list = await call('notify', { action: 'owner_companies' }, { token: 'tok-owner' });
    const c = list.body.companies.find((x) => x.id === ORG2);
    assert.equal(c.shared_ai, true); assert.equal(c.setup.ai, 'shared'); assert.equal(c.setup.email, true);
    assert.equal((await call('notify', { action: 'owner_set_plan', org_id: ORG2, ai_daily_limit: 9999 }, { token: 'tok-acme' })).status, 403);
    assert.equal((await call('notify', { action: 'owner_set_plan', org_id: ORG2, shared_ai: false }, { token: 'tok-owner' })).status, 200);
    assert.equal(psql(`select org_setup('${ORG2}')->>'ai' is null`), 't');
  });
} finally {
  if (failed || process.env.E2E_LOGS) for (const [n, l] of Object.entries(fnLogs)) if (l.trim()) console.log(`--- ${n} log ---\n${l.slice(-1500)}`);
  for (const k of kids) k.kill();
  gateway.close();
  await pg.stop().catch(() => {});
}
process.exit(failed ? 1 : 0);
