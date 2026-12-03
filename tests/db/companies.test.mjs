// Selling the app to companies (032): closed sign-up, companies made by the owner, disabling.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, migrate, addUser, asUser, rows } from './harness.mjs';

let db, owner, boss, stranger, first, acme;
const one = async (q, sql, p) => (await rows(q, sql, p))[0];
const orgOf = async (u) => (await one(db, 'select org_id from team_members where user_id = $1', [u]))?.org_id;

before(async () => {
  db = await freshDb();
  await migrate(db);
  owner = await addUser(db, 'me@plinkmind.test');
  boss = await addUser(db, 'boss@acme.test', { company: 'Acme Drones', name: 'Ravi' }, { plinkmind_company: true });
  stranger = await addUser(db, 'someone@gmail.test', { company: 'Free Rider' });
  first = await orgOf(owner);
  acme = await orgOf(boss);
});

test('a new installation: the first login owns the original organisation and is the owner', async () => {
  assert.equal((await one(db, 'select is_default from organizations where id = $1', [first])).is_default, true);
  assert.equal(await asUser(db, owner, async (q) => (await one(q, 'select is_platform_owner() v')).v), true);
});

test('a company the owner creates gets its own empty organisation, with the admin named', async () => {
  assert.notEqual(acme, first);
  assert.deepEqual(await one(db, 'select role, name from team_members where user_id = $1', [boss]), { role: 'admin', name: 'Ravi' });
  assert.equal((await one(db, 'select name from organizations where id = $1', [acme])).name, 'Acme Drones');
  assert.equal(await asUser(db, boss, async (q) => (await one(q, 'select is_platform_owner() v')).v), false);
});

test('signing up on your own gives no organisation and no data', async () => {
  assert.equal(await orgOf(stranger), undefined);
  assert.equal((await one(db, `select count(*)::int n from organizations where name = 'Free Rider'`)).n, 0);
  await asUser(db, stranger, async (q) => {
    assert.equal((await one(q, 'select current_org_id() v')).v, null);
    assert.equal((await one(q, 'select count(*)::int n from leads')).n, 0);
  });
});

test('a user cannot give themselves the company flag', async () => {
  await assert.rejects(asUser(db, stranger, (q) => q.query(`update auth.users set raw_app_meta_data = '{"plinkmind_company":true}'`)), /permission denied/);
});

test('a disabled company sees nothing at once; enabling brings everything back', async () => {
  await db.query(`insert into leads (org_id, name) values ($1, 'Acme lead')`, [acme]);
  const seen = () => asUser(db, boss, async (q) => (await one(q, 'select count(*)::int n from leads')).n);
  assert.equal(await seen(), 1);
  await db.query('update organizations set disabled_at = now() where id = $1', [acme]);
  assert.equal(await seen(), 0);
  assert.equal(await asUser(db, boss, async (q) => (await one(q, 'select current_org_id() v')).v), null);
  await db.query('update organizations set disabled_at = null where id = $1', [acme]);
  assert.equal(await seen(), 1);
});

test('a company cannot disable or rename others, or itself', async () => {
  await assert.rejects(asUser(db, boss, (q) => q.query(`update organizations set disabled_at = now() where id = $1`, [first])), /permission denied/);
  await assert.rejects(asUser(db, boss, (q) => q.query(`update organizations set disabled_at = null`)), /permission denied/);
  assert.equal((await one(db, 'select disabled_at from organizations where id = $1', [first])).disabled_at, null);
});

test('setup_company: the server sets up a company for a new login, once; signed-in users cannot call it', async () => {
  const u = await addUser(db, 'new@beta.test'); // like Supabase: the flag arrives after the login, so no company yet
  assert.equal(await orgOf(u), undefined);
  const org = (await one(db, `select setup_company($1, 'New@Beta.test', 'Beta Labs', 'Asha') v`, [u])).v;
  assert.equal(await orgOf(u), org);
  assert.deepEqual(await one(db, 'select role, name, email from team_members where user_id = $1', [u]), { role: 'admin', name: 'Asha', email: 'new@beta.test' });
  assert.equal((await one(db, 'select company_name from bot_settings where org_id = $1', [org])).company_name, 'Beta Labs');
  assert.equal((await one(db, `select setup_company($1, 'new@beta.test', 'Again') v`, [u])).v, org); // a retry changes nothing
  await assert.rejects(asUser(db, stranger, (q) => q.query(`select setup_company($1, 'x@y.z', 'Mine')`, [stranger])), /permission denied/);
});
