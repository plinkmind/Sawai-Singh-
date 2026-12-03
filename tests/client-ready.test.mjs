// Nothing a client's customer sees carries the product's own company, website or old VR wording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { draftFor, alertIdeas } from '../src/finder/drafts.js';
import { ideasFor } from '../src/finder/setupPlan.js';
import { makeIcs } from '../supabase/functions/_shared/extras.ts';
import { wantedSearches } from '../supabase/functions/finder/autosearch.ts';

globalThis.window = { location: { origin: 'https://sales.client.test' } };

const settings = { company_name: 'SunGrid Solar', sender_name: 'Priya', website: 'https://sungrid.test', contact_phone: '+91 98290 00000' };
const offering = { name: 'Rooftop solar', description: 'We install rooftop solar for factories and schools. Ten years of service.' };

test('email drafts speak for the client, with their name, website and offering', () => {
  const d = draftFor({ title: 'Tender for 200 kW rooftop solar', url: 'https://tenders.test/1' }, offering, settings, '');
  assert.match(d.subject, /Tender for 200 kW rooftop solar/);
  assert.match(d.body, /SunGrid Solar offers Rooftop solar: We install rooftop solar for factories and schools\./);
  assert.match(d.body, /Regards,\nPriya\nSunGrid Solar · https:\/\/sungrid\.test · \+91 98290 00000/);
  assert.match(d.body, /https:\/\/sales\.client\.test\/chat\?page=opp/);
  // nothing known about the client yet: still nothing from the product's own company
  const bare = draftFor({ title: 'Need CCTV', kind: 'prospect', org_name: 'City Hospital' }, null, {}, '');
  for (const t of [bare.subject, bare.body, bare.reply]) assert.doesNotMatch(t, /plinkmind|\bVR\b|AR \/ VR|immersive/i);
});

test('calendar invites come from the client company', () => {
  const ics = makeIcs({ uid: 'u1', startIso: '2026-11-20T05:30:00Z', title: 'Call', description: 'x', organizer: 'sales@sungrid.test', company: 'SunGrid Solar' });
  assert.match(ics, /ORGANIZER;CN=SunGrid Solar:mailto:sales@sungrid\.test/);
  assert.match(ics, /DESCRIPTION:Call with SunGrid Solar/);
  assert.doesNotMatch(ics, /CN=PlinkMind|Call with PlinkMind/);
});

test('Google Alerts ideas come from the client\'s offerings', () => {
  const ideas = alertIdeas([{ name: 'Rooftop solar', keywords: 'solar EPC' }]);
  assert.equal(ideas[0].offering, 'Rooftop solar');
  assert.ok(ideas[0].terms.includes('"Rooftop solar" tender'));
  assert.deepEqual(alertIdeas([]), []);
});

test('an unknown kind of business gets no guessed customers (and is told to fill in "Who buys it")', () => {
  assert.deepEqual(ideasFor('Software & IT'), []);
  const r = wantedSearches([{ id: 'o1', name: 'Payroll software', category: 'Software & IT' }], { scope: 'local', country: 'India', cities: ['Pune'] }, { serper: true });
  assert.equal(r.searches.length, 0);
  assert.match(r.note, /Who buys it" for Payroll software/);
});

test('the product files hold no one-business content', () => {
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : /\.(jsx?|ts|css|html)$/.test(f) && files.push(p); } };
  walk(fileURLToPath(new URL('../src', import.meta.url))); // fileURLToPath: also right on Windows
  for (const f of files) {
    const s = readFileSync(f, 'utf8');
    assert.doesNotMatch(s, /plinkmind\.world|NEP 2020|toolkit/i, f);
  }
});

test('each company sends through its own Brevo account; the server key only serves the owner\'s company', async () => {
  const { emailKey } = await import('../supabase/functions/_shared/email.ts');
  const { runAsOrg } = await import('../supabase/functions/_shared/tenant.ts');
  // app_secrets answers with the company's own key; organizations answers whether it is the owner's company
  const dbWith = (secret, isDefault) => ({
    from: (t) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: t === 'organizations' ? { is_default: isDefault } : secret ? { secret } : null }) }) }) }),
  });
  const before = globalThis.Deno.env.get;
  globalThis.Deno.env.get = (n) => (n === 'BREVO_API_KEY' ? 'server-key' : undefined);
  try {
    assert.equal(await runAsOrg('11111111-1111-4111-8111-111111111111', () => emailKey(dbWith('client-key', false))), 'client-key');
    assert.equal(await runAsOrg('22222222-2222-4222-8222-222222222222', () => emailKey(dbWith(null, true))), 'server-key');
    assert.equal(await runAsOrg('33333333-3333-4333-8333-333333333333', () => emailKey(dbWith(null, false))), '');
  } finally { globalThis.Deno.env.get = before; }
});
