// The owner's AI lent to customer companies: right key to the right address, counted, and never named.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { aiChat, loadAIConfig, modelLabel } from '../supabase/functions/_shared/ai.ts';
import { runAsOrg } from '../supabase/functions/_shared/tenant.ts';
import { brevoInput, brevoProblem } from '../supabase/functions/autopilot/brevoSetup.ts';
import { planInput } from '../supabase/functions/notify/owner.ts';

const ORG = '22222222-2222-4222-8222-222222222222';
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function fakeDb(own, { ai = 'shared', allow = true } = {}) {
  const calls = [];
  const q = (row) => { const c = { select: () => c, eq: () => c, maybeSingle: async () => ({ data: row }) }; return c; };
  return { calls,
    from: (t) => q(t === 'bot_settings' ? own : { secret: 'client-key' }),
    unscoped: {
      from: (t) => q({ organizations: { id: 'boss' }, bot_settings: { ai_base_url: 'https://owner-ai.test/v1', ai_model: 'owner-model', ai_has_key: true }, app_secrets: { secret: 'owner-key' } }[t]),
      rpc: async (fn, a) => { calls.push([fn, a]); return { data: fn === 'org_setup' ? { ai } : allow, error: null }; },
    } };
}
const answer = (status, body) => { const seen = []; globalThis.fetch = async (url, o) => { seen.push({ url: String(url), auth: o.headers.authorization }); return new Response(JSON.stringify(body), { status }); }; return seen; };
const msg = [{ role: 'user', content: 'hi' }];

test('a company without AI uses the owner\'s model, and each request is counted', () => runAsOrg(ORG, async () => {
  const db = fakeDb({});
  const cfg = await loadAIConfig(db, 0.7);
  assert.equal(modelLabel(cfg), 'PlinkMind AI');
  const seen = answer(200, { choices: [{ message: { content: 'hello' } }] });
  assert.equal(await aiChat(cfg, msg), 'hello');
  assert.deepEqual(seen, [{ url: 'https://owner-ai.test/v1/chat/completions', auth: 'Bearer owner-key' }]);
  assert.deepEqual(db.calls.at(-1), ['use_shared_ai', { p_org: ORG, p_share: 0.7 }]);
}));

test('a company that types its own address never gets the owner\'s key sent there', () => runAsOrg(ORG, async () => {
  const cfg = await loadAIConfig(fakeDb({ ai_base_url: 'https://client.test/v1', ai_model: 'x', ai_has_key: false }));
  assert.equal(cfg.key, ''); assert.equal(cfg.shared, undefined);
}));

test('over the limit nothing is sent; switched off means no AI', () => runAsOrg(ORG, async () => {
  const seen = answer(200, {});
  await assert.rejects(aiChat(await loadAIConfig(fakeDb({}, { allow: false })), msg), /allowance is used up/);
  assert.equal(seen.length, 0);
  assert.equal(await loadAIConfig(fakeDb({}, { ai: null })), null);
}));

test('errors of the shared AI do not name the owner\'s model or account', () => runAsOrg(ORG, async () => {
  answer(404, { error: { message: 'model owner-model not found in organization org_123' } });
  await assert.rejects(aiChat(await loadAIConfig(fakeDb({})), msg), (e) => { assert.doesNotMatch(e.message, /owner-model|org_123/); return true; });
}));

test('Brevo is checked before it is saved, with plain answers', async () => {
  assert.match(brevoInput({ key: 'xsmtpsib-aaaaaaaaaaaaaaaaaaaa', sender_email: 'a@b.co' }).error, /SMTP key/);
  assert.match(brevoInput({ key: 'x', sender_email: 'a@b.co' }).error, /API key/);
  assert.match(brevoInput({ key: 'xkeysib-aaaaaaaaaaaaaaaaaaaa', sender_email: 'nope' }).error, /email address/);
  const v = brevoInput({ key: ' xkeysib-aaaaaaaaaaaaaaaaaaaa ', sender_email: 'Sales@Acme.co', sender_name: 'Acme' });
  const get = (status, body) => async () => new Response(JSON.stringify(body), { status });
  assert.match(await brevoProblem(v, get(401, { message: 'Key not found' })), /refused this key/);
  assert.match(await brevoProblem(v, get(401, { message: 'We have detected you are using an unrecognised IP address' })), /Authorised IPs/);
  assert.match(await brevoProblem(v, get(200, { senders: [] })), /not a sender/);
  assert.match(await brevoProblem(v, get(200, { senders: [{ email: 'sales@acme.co', active: false }] })), /not verified/);
  assert.equal(await brevoProblem(v, get(200, { senders: [{ email: 'Sales@acme.co', active: true }] })), null);
});

test('the AI choice for a company: on with 300 a day unless the owner says otherwise', () => {
  assert.deepEqual(planInput({}), { shared_ai: true, ai_daily_limit: 300 });
  assert.deepEqual(planInput({ shared_ai: false, ai_daily_limit: '50' }), { shared_ai: false, ai_daily_limit: 50 });
  assert.match(planInput({ ai_daily_limit: -1 }).error, /whole number/);
});
