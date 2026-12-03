// Settings → Companies: who may use it, what a new company needs, and what disabling does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { companyInput, createCompany, isOwner, passwordProblem, resetCompanyPassword, setCompanyActive } from '../supabase/functions/notify/owner.ts';

// a stand-in for the service-role client: tables answer from `data`, auth calls are recorded
function fakeRaw(data = {}) {
  const log = [];
  const from = (table) => {
    const q = { table, filters: {}, patch: null };
    const rowsNow = () => (data[table] ?? []).filter((r) => Object.entries(q.filters).every(([k, v]) => r[k] === v));
    const chain = {
      select: () => chain, order: () => chain,
      eq: (k, v) => { q.filters[k] = v; return chain; },
      update: (p) => { q.patch = p; log.push({ update: table, p }); return chain; },
      maybeSingle: async () => ({ data: rowsNow()[0] ?? null }),
      then: (res) => res({ data: rowsNow(), error: null }),
    };
    return chain;
  };
  const auth = { admin: {
    createUser: async (o) => { log.push({ createUser: o }); return { data: { user: { id: 'u-new' } } }; }, // like Supabase: no company yet
    updateUserById: async (id, o) => { log.push({ updateUser: id, o }); return { error: null }; },
    deleteUser: async (id) => { log.push({ deleteUser: id }); },
  } };
  const rpc = async (fn, args) => { log.push({ rpc: fn, args }); return data.rpcError ? { data: null, error: { message: data.rpcError } } : { data: 'org-new', error: null }; };
  return { from, auth, rpc, log };
}

test('only an active admin of the original organisation is the owner', async () => {
  const raw = fakeRaw({ organizations: [{ id: 'own', is_default: true }, { id: 'acme', is_default: false }] });
  assert.equal(await isOwner(raw, { role: 'admin', org_id: 'own' }), true);
  assert.equal(await isOwner(raw, { role: 'rep', org_id: 'own' }), false);
  assert.equal(await isOwner(raw, { role: 'admin', org_id: 'acme' }), false);
});

test('a new company needs a name, a valid email and a real password', () => {
  assert.match(companyInput({ company: 'A', email: 'a@b.co', password: 'abcdefgh12' }).error, /company name/);
  assert.match(companyInput({ company: 'Acme', email: 'nope', password: 'abcdefgh12' }).error, /email/);
  assert.match(companyInput({ company: 'Acme', email: 'a@b.co', password: 'short1' }).error, /10 characters/);
  assert.match(passwordProblem('onlyletterslong'), /number/);
  assert.deepEqual(companyInput({ company: '  Acme   Drones ', name: 'Ravi', email: 'Boss@Acme.CO', password: 'abcdefgh12' }),
    { company: 'Acme Drones', name: 'Ravi', email: 'boss@acme.co', password: 'abcdefgh12' });
});

test('creating a company makes a confirmed login flagged as a company', async () => {
  const raw = fakeRaw({ team_members: [] });
  const r = await createCompany(raw, { company: 'Acme', name: 'Ravi', email: 'boss@acme.co', password: 'abcdefgh12' });
  assert.deepEqual(r, { ok: true, org_id: 'org-new', email: 'boss@acme.co', company: 'Acme' });
  const made = raw.log.find((x) => x.createUser).createUser;
  assert.equal(made.email_confirm, true);
  assert.deepEqual(made.app_metadata, { plinkmind_company: true });
  assert.deepEqual(raw.log.find((x) => x.rpc).args, { p_user: 'u-new', p_email: 'boss@acme.co', p_company: 'Acme', p_name: 'Ravi' });
});

test('if the company cannot be set up, the new login is removed again', async () => {
  const raw = fakeRaw({ team_members: [], rpcError: 'function setup_company does not exist' });
  const r = await createCompany(raw, { company: 'Acme', email: 'boss@acme.co', password: 'abcdefgh12' });
  assert.match(r.error, /033_company_setup\.sql/);
  assert.deepEqual(raw.log.find((x) => x.deleteUser), { deleteUser: 'u-new' });
});

test('an email that already has a login is refused', async () => {
  const raw = fakeRaw({ team_members: [{ email: 'boss@acme.co', org_id: 'x' }] });
  assert.match((await createCompany(raw, { company: 'Acme', email: 'boss@acme.co', password: 'abcdefgh12' })).error, /already has a login/);
});

test('disabling stops the agents and blocks every login; the own company cannot be disabled', async () => {
  const data = { organizations: [{ id: 'own', is_default: true, name: 'Mine' }, { id: 'acme', is_default: false, name: 'Acme' }],
    team_members: [{ user_id: 'u1', org_id: 'acme' }, { user_id: 'u2', org_id: 'acme' }] };
  const raw = fakeRaw(data);
  assert.match((await setCompanyActive(raw, { org_id: 'own', active: false })).error, /can't be disabled/);
  const r = await setCompanyActive(raw, { org_id: 'acme', active: false });
  assert.equal(r.ok, true);
  assert.equal(raw.log.find((x) => x.update === 'organizations').p.agents_state, 'stopped');
  assert.deepEqual(raw.log.filter((x) => x.updateUser).map((x) => [x.updateUser, x.o.ban_duration]), [['u1', '876000h'], ['u2', '876000h']]);
  const raw2 = fakeRaw(data);
  await setCompanyActive(raw2, { org_id: 'acme', active: true });
  assert.equal(raw2.log.find((x) => x.update === 'organizations').p.disabled_at, null);
  assert.deepEqual(raw2.log.filter((x) => x.updateUser).map((x) => x.o.ban_duration), ['none', 'none']);
});

test('reset password changes the company admin\'s password, never the owner\'s', async () => {
  const raw = fakeRaw({ organizations: [{ id: 'own', is_default: true }, { id: 'acme', is_default: false }],
    team_members: [{ user_id: 'u1', org_id: 'acme', role: 'admin', email: 'boss@acme.co' }] });
  assert.match((await resetCompanyPassword(raw, { org_id: 'own', password: 'abcdefgh12' })).error, /Change my password/);
  assert.deepEqual(await resetCompanyPassword(raw, { org_id: 'acme', password: 'newpass2026x' }), { ok: true, email: 'boss@acme.co' });
  assert.deepEqual(raw.log.find((x) => x.updateUser), { updateUser: 'u1', o: { password: 'newpass2026x' } });
});
