// Settings → Clear data, on the real SQL: admins only, only their own organisation,
// and the "do not contact" list survives.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, migrate, addUser, asUser, rows } from './harness.mjs';

let db, boss, rep, other, org, otherOrg;
const one = async (q, sql, p) => (await rows(q, sql, p))[0];
const count = async (t, o) => (await one(db, `select count(*)::int n from ${t} where org_id = $1`, [o])).n;

before(async () => {
  db = await freshDb();
  await migrate(db);
  await addUser(db, 'owner@plinkmind.test'); // the first login owns the original organisation
  boss = await addUser(db, 'boss@one.test', { company: 'One' }, { plinkmind_company: true }); // companies the owner created
  other = await addUser(db, 'boss@two.test', { company: 'Two' }, { plinkmind_company: true });
  org = (await one(db, 'select org_id from team_members where user_id = $1', [boss])).org_id;
  otherOrg = (await one(db, 'select org_id from team_members where user_id = $1', [other])).org_id;
  rep = await addUser(db, 'rep@one.test');
  await db.query(`insert into team_members (user_id, email, role, org_id) values ($1, 'rep@one.test', 'rep', $2)`, [rep, org]);
  for (const o of [org, otherOrg]) {
    await db.query(`insert into offerings (org_id, name) values ($1, 'VR lab')`, [o]);
    const lead = (await one(db, `insert into leads (org_id, name) values ($1, 'Asha') returning id`, [o])).id;
    const conv = (await one(db, `insert into conversations (org_id, visitor_id, lead_id) values ($1, 'v1', $2) returning id`, [o, lead])).id;
    await db.query(`insert into messages (org_id, conversation_id, role, content) values ($1, $2, 'visitor', 'hi')`, [o, conv]);
    await db.query(`insert into calls (org_id, lead_id, conversation_id, name, status) values ($1, $2, $3, 'Asha', 'requested')`, [o, lead, conv]);
    await db.query(`insert into opportunities (org_id, url, title, dedupe_key, lead_id) values ($1, 'https://a.test/1', 'Tender', 'k1', $2)`, [o, lead]);
    await db.query(`insert into alerts (org_id, kind, title) values ($1, 'info', 'x')`, [o]);
    await db.query(`insert into do_not_contact (org_id, email) values ($1, 'stop@x.test')`, [o]);
  }
});

test('only an admin, and only after typing DELETE', async () => {
  await assert.rejects(asUser(db, rep, (q) => q.query(`select clear_org_data('DELETE')`)), /Only an admin/);
  await assert.rejects(asUser(db, boss, (q) => q.query(`select clear_org_data('delete please')`)), /Type DELETE/);
  assert.equal(await count('leads', org), 1);
});

test('deletes the sales data of this organisation only; setup, settings and do-not-contact stay', async () => {
  await db.query(`update organizations set agents_state = 'running' where id = $1`, [org]);
  const res = await asUser(db, boss, (q) => q.query(`select clear_org_data('DELETE') r`));
  assert.equal(res.rows[0].r.leads, 1);
  for (const t of ['leads', 'conversations', 'messages', 'calls', 'opportunities', 'alerts']) {
    assert.equal(await count(t, org), 0, `${t} left in this organisation`);
    assert.equal(await count(t, otherOrg), 1, `${t} touched in the other organisation`);
  }
  assert.equal(await count('offerings', org), 1);
  assert.equal(await count('do_not_contact', org), 1);
  assert.equal(await count('bot_settings', org), 1);
  assert.equal((await one(db, `select agents_state from organizations where id = $1`, [org])).agents_state, 'stopped');
});

test('with the setup too: offerings go, the do-not-contact list still stays', async () => {
  await asUser(db, boss, (q) => q.query(`select clear_org_data('DELETE', true)`));
  assert.equal(await count('offerings', org), 0);
  assert.equal(await count('offerings', otherOrg), 1);
  assert.equal(await count('do_not_contact', org), 1);
  assert.equal((await one(db, `select setup_done from bot_settings where org_id = $1`, [org])).setup_done, false);
});
