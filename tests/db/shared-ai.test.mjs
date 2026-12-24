// 037: customer companies use the owner's AI within a daily limit, and start by themselves once.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { freshDb, migrate, addUser, asUser, asService, rows, MIGRATIONS } from './harness.mjs';

let db, owner, boss, first, acme;
const one = async (q, sql, p) => (await rows(q, sql, p))[0];
const setup = async (org) => (await one(db, 'select org_setup($1) v', [org])).v;
const start = async (org = null) => (await one(db, 'select auto_start_companies($1) v', [org])).v;
const state = async (org) => (await one(db, 'select agents_state s from organizations where id = $1', [org])).s;
const finish = async (org) => {
  await db.query(`insert into websites (org_id, url, status) values ($1, 'https://acme.test', 'ready')`, [org]);
  await db.query(`insert into offerings (org_id, name) values ($1, 'Drone survey')`, [org]);
  await db.query(`update bot_settings set sender_email = 'sales@acme.test' where org_id = $1`, [org]);
  await db.query(`insert into app_secrets (org_id, name, secret) values ($1, 'brevo_key', 'xkeysib-test')`, [org]);
};
const company = async (email, name) => {
  const u = await addUser(db, email);
  return { u, org: (await one(db, 'select setup_company($1, $2, $3) v', [u, email, name])).v };
};

before(async () => {
  db = await freshDb();
  await migrate(db);
  owner = await addUser(db, 'me@plinkmind.test');
  first = (await one(db, 'select org_id v from team_members where user_id = $1', [owner])).v;
  ({ u: boss, org: acme } = await company('boss@acme.test', 'Acme Drones'));
});

test('a new company shares the AI only once the owner has one', async () => {
  assert.equal((await setup(acme)).ai, null);
  await db.query(`update bot_settings set ai_base_url = 'https://secret-ai.test/v1', ai_model = 'secret-model', ai_has_key = true where org_id = $1`, [first]);
  assert.equal((await setup(acme)).ai, 'shared');
  assert.equal((await setup(first)).ai, 'own');
});

test('a company never sees the key, address or model, and cannot change its limit', async () => {
  await db.query(`insert into app_secrets (org_id, name, secret) values ($1, 'ai_key', 'sk-owner')`, [first]);
  await asUser(db, boss, async (q) => {
    const seen = JSON.stringify((await one(q, 'select my_setup() v')).v);
    assert.match(seen, /"shared"/);
    assert.doesNotMatch(seen, /secret|sk-owner/);
  });
  for (const sql of ['select * from org_plans', 'update org_plans set ai_daily_limit = 99999', 'select * from ai_usage', 'delete from ai_usage',
    `select use_shared_ai('${acme}')`, `select org_setup('${first}')`, 'select auto_start_companies()']) {
    await assert.rejects(asUser(db, boss, (q) => q.query(sql)), /permission denied/, sql);
  }
});

test('the daily limit holds, searching stops at its share, and yesterday does not count', async () => {
  await db.query('update org_plans set ai_daily_limit = 10 where org_id = $1', [acme]);
  const use = (share) => asService(db, async (q) => (await one(q, 'select use_shared_ai($1, $2) v', [acme, share])).v);
  for (let i = 0; i < 7; i++) assert.equal(await use(0.7), true);
  assert.equal(await use(0.7), false);
  for (let i = 0; i < 3; i++) assert.equal(await use(1), true);
  assert.equal(await use(1), false);
  assert.equal((await setup(acme)).ai_used, 10);
  await db.query('update ai_usage set day = day - 1');
  assert.equal(await use(1), true);
  await db.query('update org_plans set shared_ai = false where org_id = $1', [acme]);
  assert.equal(await use(1), false);
  await db.query('update org_plans set shared_ai = true, ai_daily_limit = 300 where org_id = $1', [acme]);
  await db.query('update organizations set disabled_at = now() where id = $1', [acme]);
  assert.equal(await use(1), false);
  await db.query('update organizations set disabled_at = null where id = $1', [acme]);
});

test('a company with its own AI uses that one', async () => {
  await db.query(`update bot_settings set ai_base_url = 'https://own.test/v1', ai_model = 'm' where org_id = $1`, [acme]);
  assert.equal((await setup(acme)).ai, 'own');
  await db.query(`update bot_settings set ai_base_url = null, ai_model = null where org_id = $1`, [acme]);
});

test('automation starts by itself when website, offerings and Brevo are there, and only once', async () => {
  assert.equal(await start(), 0);
  assert.equal(await state(acme), 'stopped');
  await finish(acme);
  assert.equal(await start(), 1);
  assert.equal(await state(acme), 'running');
  const s = await one(db, 'select autopilot_on, target_market, target_country, alert_emails from bot_settings where org_id = $1', [acme]);
  assert.deepEqual(s, { autopilot_on: true, target_market: 'country', target_country: 'India', alert_emails: 'boss@acme.test' });
  assert.ok((await one(db, `select count(*)::int n from agent_tasks where org_id = $1`, [acme])).n > 0);
  await asUser(db, boss, (q) => q.query(`select set_agents_state('stopped')`));
  assert.equal(await start(), 0);
  assert.equal(await state(acme), 'stopped');
});

test('someone who stopped the agents before the setup was complete is not overruled', async () => {
  const { u, org } = await company('boss@beta.test', 'Beta');
  await asUser(db, u, (q) => q.query(`select set_agents_state('stopped')`));
  await finish(org);
  assert.equal(await start(org), 0);
  assert.equal(await state(org), 'stopped');
});

test('replies use the owner\'s reply domain only when it is connected', async () => {
  assert.equal((await setup(acme)).replies, null);
  await db.query(`update bot_settings set reply_domain = 'reply.plinkmind.test', inbound_connected = true where org_id = $1`, [first]);
  assert.equal((await setup(acme)).replies, 'shared');
});

test('updating an installation: existing companies share the AI but are not started', async () => {
  const old = await freshDb();
  await migrate(old, { to: 36 });
  await addUser(old, 'me@plinkmind.test');
  const u = await addUser(old, 'boss@old.test');
  const org = (await one(old, `select setup_company($1, 'boss@old.test', 'Old Co') v`, [u])).v;
  const file = readFileSync(join(MIGRATIONS, '037_shared_ai.sql'), 'utf8');
  await old.exec(file); await old.exec(file); // safe to run twice
  assert.deepEqual(await one(old, 'select shared_ai, shared_replies, auto_start from org_plans where org_id = $1', [org]), { shared_ai: true, shared_replies: false, auto_start: false });
  assert.equal((await one(old, 'select count(*)::int n from org_plans')).n, 1); // not the owner's own company
});
