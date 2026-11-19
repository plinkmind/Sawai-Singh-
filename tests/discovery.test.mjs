// Discovery: buyers are found from what you sell (no city needed), matches are kept
// even without a contact, and the contact is looked up afterwards without ever taking
// a news site's own address for the buyer's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { marketOf, marketLabel, intentQueries, intentOf, bingMarket, googleCountry } from '../supabase/functions/finder/intent.ts';
import { wantedSources } from '../supabase/functions/finder/auto.ts';
import { scoreItem, hasBuyingIntent, nameTerms } from '../supabase/functions/finder/match.ts';
import { contactFromText, isThirdParty, publicUrl, enrichOne } from '../supabase/functions/finder/enrich.ts';
import { freshDb, migrate } from './db/harness.mjs';

test('marketOf: nothing set → the whole country; cities → local; worldwide has no country', () => {
  assert.deepEqual(marketOf({}), { scope: 'country', country: 'India', cities: [] });
  assert.deepEqual(marketOf({ target_cities: 'Jaipur, Delhi' }), { scope: 'local', country: 'India', cities: ['Jaipur', 'Delhi'] });
  assert.deepEqual(marketOf({ target_market: 'worldwide', target_cities: 'Jaipur' }), { scope: 'worldwide', country: null, cities: [] });
  assert.equal(marketLabel(marketOf({ target_market: 'country', target_country: 'UAE' })), 'UAE');
  assert.equal(bingMarket(marketOf({ target_country: 'UK' })), 'en-GB');
  assert.equal(googleCountry(marketOf({ target_market: 'worldwide' })), null);
});

test('intentQueries: buying-intent searches from the offering alone', () => {
  const q = intentQueries({ name: 'Drone surveying', keywords: '' }, marketOf({}));
  assert.equal(q.news.length, 1);
  assert.match(q.news[0], /^"drone surveying" \(tender OR RFP OR "request for quotation"/);
  assert.match(q.news[0], / India$/);
  assert.ok(q.web.length >= 2 && q.web.some((w) => w.includes('"looking for"')));
  const ww = intentQueries({ name: 'Drone surveying' }, marketOf({ target_market: 'worldwide' }));
  assert.doesNotMatch(ww.news[0], /India/);
});

test('wantedSources: every offering gets searches, whatever its category, with no city', () => {
  const offerings = [{ id: 'o1', name: 'Payroll software', category: 'HR tech' }, { id: 'o2', name: 'XR classroom', category: 'Education', keywords: 'vr lab' }];
  const free = wantedSources(offerings, marketOf({}));
  assert.ok(free.filter((s) => s.offering_id === 'o1' && s.kind === 'rss').length >= 1);
  assert.ok(free.some((s) => s.offering_id === 'o1' && s.kind === 'freelancer'));
  assert.ok(free.every((s) => s.kind !== 'websearch')); // open-web searches only with the Serper key
  assert.ok(wantedSources(offerings, marketOf({}), { web: true }).some((s) => s.kind === 'websearch'));
  assert.equal(new Set(free.map((s) => s.auto_key)).size, free.length);
  // another market → other searches (so changing the market rebuilds them)
  const us = wantedSources(offerings, marketOf({ target_country: 'United States' }));
  assert.ok(us.every((s) => !free.some((f) => f.auto_key === s.auto_key) || s.kind === 'freelancer'));
  assert.ok(us.filter((s) => s.auto_key.startsWith('bing:')).every((s) => s.url.includes('setmkt=en-US')));
  // one Google News search per offering too, in the market's own edition
  const g = us.filter((s) => s.auto_key.startsWith('gnews:'));
  assert.equal(g.length, offerings.length);
  assert.ok(g.every((s) => s.url.startsWith('https://news.google.com/rss/search?q=') && s.url.includes('gl=US') && s.url.includes('ceid=US:en')));
});

test('scoreItem: an offering outside the built-in categories still matches by its own name', () => {
  const offerings = [{ id: 'p', name: 'Payroll software', category: 'HR tech' }];
  const hit = scoreItem('Tender for payroll software for municipal staff', '', offerings);
  assert.equal(hit.offering_id, 'p');
  assert.ok(hit.score >= 35, String(hit.score));
  // one shared ordinary word is not a match
  assert.equal(scoreItem('Tender for accounting software licences', '', offerings).offering_id, null);
  assert.deepEqual(nameTerms('VR lab (K-12)').phrase, 'vr lab');
});

test('intent: recognises people asking to buy, not news or jobs', () => {
  assert.equal(intentOf('E-tender for supply of VR headsets'), 'tender');
  assert.equal(intentOf('Request for quotation: aerial survey'), 'rfp');
  assert.equal(intentOf('We are looking for an AR app developer'), 'request');
  assert.equal(intentOf('VR market to reach $50 billion'), null);
  assert.equal(hasBuyingIntent('Looking for a company to build an immersive showroom'), true);
  assert.equal(hasBuyingIntent('Internship: looking for a VR developer course'), false);
});

test('contactFromText: a news page never gives its own address as the buyer contact', () => {
  const text = 'The university invites bids. Write to procurement@stateuni.ac.in. Tips for our newsroom: tips@dailynews.com or 98290 12345';
  assert.deepEqual(contactFromText(text, 'dailynews.com', true), { email: 'procurement@stateuni.ac.in', phone: null });
  assert.deepEqual(contactFromText('Newsroom: tips@dailynews.com', 'dailynews.com', true), { email: null, phone: null });
  // the buyer's own page: its address and phone are the contact
  assert.deepEqual(contactFromText('Contact ee.pwd@rajasthan.gov.in, 98290 12345', 'rajasthan.gov.in', false), { email: 'ee.pwd@rajasthan.gov.in', phone: '9829012345' });
});

test('enrichment only reads ordinary public pages, and knows marketplaces', () => {
  assert.equal(publicUrl('https://tenders.example.gov.in/x'), true);
  for (const u of ['http://127.0.0.1/x', 'http://localhost/x', 'https://intranet/x', 'ftp://a.com/x', 'https://db.internal/x', 'nonsense']) assert.equal(publicUrl(u), false, u);
  assert.equal(isThirdParty('freelancer.com'), true);
  assert.equal(isThirdParty('in.linkedin.com'), true);
  assert.equal(isThirdParty('pwd.rajasthan.gov.in'), false);
});

test('enrichOne: gives up after two tries, and never invents a contact', async () => {
  // a freelancer listing: the page is not read, there is no AI → nothing found
  const opp = { url: 'https://www.freelancer.com/projects/x', title: 'Need a VR app', summary: 'Budget $500', enrich_attempts: 0 };
  const first = await enrichOne(opp, { db: null }, 'freelancer');
  assert.equal(first.contact_status, 'pending');
  assert.equal(first.contact_email, undefined);
  const second = await enrichOne({ ...opp, enrich_attempts: 1 }, { db: null }, 'freelancer');
  assert.equal(second.contact_status, 'not_found');
  // the AI may only return an address that is written in the text
  const made = await enrichOne(opp, { db: null, ask: async () => ({ buyer: 'Acme', email: 'ceo@acme.com' }) }, 'freelancer');
  assert.equal(made.contact_email, undefined);
  assert.equal(made.org_name, 'Acme');
});

test('no database file holds a project address or a secret; the schedule is set up with one checked command', async () => {
  const { readdirSync } = await import('node:fs');
  const dir = new URL('../supabase/migrations/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql'))) {
    const text = readFileSync(new URL(f, dir), 'utf8');
    assert.doesNotMatch(text, /https:\/\/[a-z0-9]{20}\.supabase\.co/, `${f} contains a real project address`);
    assert.doesNotMatch(text, /x-cron-secret['"]?\s*[:,]\s*['"](?!YOUR-)[A-Za-z0-9_-]{20,}/, `${f} contains a real secret`);
  }
  const db = await freshDb();
  await migrate(db);
  await assert.rejects(db.query(`select plinkmind_schedule('rtvlog', 'x')`), /project address/);
  await assert.rejects(db.query(`select plinkmind_schedule('https://abcdefghijklmnopqrst.supabase.co', 'sb_publishable_abcdefghijklmnopqrstuvwxyz')`), /not the CRON_SECRET/);
  await assert.rejects(db.query(`select plinkmind_schedule('https://abcdefghijklmnopqrst.supabase.co', 'short')`), /32\+ characters/);
});
