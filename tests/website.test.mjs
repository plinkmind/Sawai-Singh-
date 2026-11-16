import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeUrl, parseRobots, robotsAllow, pageKind, parsePage, crawlSite, rulesProfile, sanitizeProfile, planFromProfile, contentHash, onOpenStreetMap } from '../supabase/functions/orchestrator/website.ts';
import { onOpenStreetMap as onOsmApp } from '../src/finder/setupPlan.js';

const page = (title, body, head = '') => `<html><head><title>${title}</title>${head}</head><body><nav><a href="/">Home</a><a href="/services">Services</a><a href="/pricing">Pricing</a><a href="/about-us">About</a><a href="/login">Login</a><a href="/blog/post">Blog</a><a href="/private/x">Private</a><a href="https://other.test/x">Other</a></nav>${body}<footer>© Acme</footer></body></html>`;
const SITE = {
  'https://acme.test/robots.txt': ['User-agent: *\nDisallow: /private/', 'text/plain'],
  'https://acme.test/': [page('Acme Drones | Aerial surveys', '<h1>Drone surveys for builders</h1><p>Acme Drones flies aerial surveys for real estate developers and construction companies across Jaipur. We help builders and real estate developers track progress.</p>',
    '<meta name="description" content="Aerial drone surveys for real estate developers and construction companies."><script type="application/ld+json">{"@type":"Organization","name":"Acme Drones","address":{"addressLocality":"Jaipur","addressCountry":"India"}}</script>'), 'text/html'],
  'https://acme.test/services': [page('Services', '<h2>Aerial site survey</h2><p>Accurate maps of your construction site, delivered within two days of the flight, for builders.</p><h2>Progress video</h2><p>Monthly progress videos that real estate developers share with their buyers and investors.</p><h2>Contact us</h2><p>Call</p>'), 'text/html'],
  'https://acme.test/pricing': [page('Pricing', '<h2>Site survey</h2><p>From ₹25,000 per site, including the map and the report for the whole site.</p>'), 'text/html'],
  'https://acme.test/about-us': [page('About', '<h2>Our story</h2><p>Founded by pilots and surveyors who wanted construction companies to see their sites clearly every week.</p>'), 'text/html'],
};
const asked = [];
const fetcher = async (url) => {
  asked.push(url);
  const hit = SITE[url] ?? SITE[url.replace(/\/$/, '')];
  if (!hit) return new Response('nope', { status: 404 });
  return new Response(hit[0], { status: 200, headers: { 'content-type': hit[1] } });
};

test('only ordinary public web addresses are read', () => {
  assert.equal(safeUrl('acme.test').href, 'https://acme.test/');
  for (const bad of ['http://localhost/', 'http://127.0.0.1/', 'http://10.0.0.5/x', 'http://169.254.169.254/latest', 'http://[::1]/', 'http://printer.local/', 'http://2130706433/', 'ftp://acme.test', 'https://user:pw@acme.test', 'https://acme.test:8443/', 'http://intranet/']) {
    assert.throws(() => safeUrl(bad), /address|public|standard/i, bad);
  }
});

test('robots.txt is respected', () => {
  const r = parseRobots('User-agent: *\nDisallow: /private/\nAllow: /private/ok\n\nUser-agent: PlinkMindBot\nDisallow: /nobots');
  assert.equal(robotsAllow(r, '/nobots/x'), false);
  assert.equal(robotsAllow(r, '/private/x'), true); // our own group applies, not *
  const all = parseRobots('User-agent: *\nDisallow: /private/\nAllow: /private/ok');
  assert.equal(robotsAllow(all, '/private/x'), false);
  assert.equal(robotsAllow(all, '/private/ok'), true);
});

test('pages are recognised by what they are about', () => {
  assert.equal(pageKind('/'), 'home');
  assert.equal(pageKind('/our-services/'), 'services');
  assert.equal(pageKind('/pricing'), 'pricing');
  assert.equal(pageKind('/case-studies/school'), 'cases');
  assert.equal(pageKind('/x', 'About us'), 'about');
});

test('reading a site: own pages only, no login/blog/disallowed/other sites', async () => {
  const crawl = await crawlSite('acme.test', { fetcher });
  assert.deepEqual(crawl.pages.map((p) => p.kind).sort(), ['about', 'home', 'pricing', 'services']);
  assert.ok(!asked.some((u) => /login|blog|private|other\.test/.test(u)), asked.join(' '));
  assert.equal((await contentHash(crawl.pages)).length, 64);
  assert.equal(await contentHash(crawl.pages), await contentHash([...crawl.pages].reverse()));
});

test('a redirect to a private address is refused', async () => {
  const evil = async (url) => url.includes('robots') ? new Response('', { status: 404 }) : new Response('', { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } });
  await assert.rejects(crawlSite('https://evil.test', { fetcher: evil }), /Could not open evil\.test.*public/);
});

test('rule-based profile: only what the site says', async () => {
  const crawl = await crawlSite('acme.test', { fetcher });
  const p = rulesProfile(crawl);
  assert.equal(p.company_name, 'Acme Drones');
  assert.match(p.description, /Aerial drone surveys/);
  assert.deepEqual(p.services.map((s) => s.name), ['Aerial site survey', 'Progress video']); // "Contact us" is not a service
  assert.deepEqual(p.cities, ['Jaipur']);
  assert.ok(p.ideal_customers.includes('Real estate developers'));
  assert.deepEqual(p.pricing, [{ item: 'Site survey', price: '₹25,000 per site' }]);
  assert.equal(p.industry, null);        // not guessed
  assert.deepEqual(p.decision_makers, []);
});

test('an AI answer is cleaned, and invented prices are dropped', async () => {
  const crawl = await crawlSite('acme.test', { fetcher });
  const p = sanitizeProfile({
    company_name: ' Acme   Drones ', description: 'x'.repeat(2000), services: [{ name: 'Survey' }, 'Video', { name: 'survey' }, { name: '' }, 7],
    ideal_customers: ['Builders', 'builders', 3, ''], cities: 'Jaipur',
    pricing: [{ item: 'Site survey', price: 'Rs 25,000' }, { item: 'Video', price: '₹99,999' }, { item: 'x', price: 'call us' }],
    case_studies: [{ title: 'Big project', url: 'https://evil.test/x' }, { title: 'About', url: 'https://acme.test/about-us' }],
  }, crawl);
  assert.equal(p.company_name, 'Acme Drones');
  assert.equal(p.description.length, 700);
  assert.deepEqual(p.services.map((s) => s.name), ['Survey', 'Video']);
  assert.deepEqual(p.ideal_customers, ['Builders']);
  assert.deepEqual(p.cities, []);
  assert.deepEqual(p.pricing, [{ item: 'Site survey', price: 'Rs 25,000' }]); // 99,999 is nowhere on the site
  assert.deepEqual(p.case_studies.map((c) => c.url), [null, 'https://acme.test/about-us']);
});

test('the profile only fills gaps: existing offerings and searches are left alone', async () => {
  const crawl = await crawlSite('acme.test', { fetcher });
  const p = rulesProfile(crawl);
  const fresh = planFromProfile(p, { offerings: 0, searches: 0, cities: [] }, 'https://acme.test');
  assert.deepEqual(fresh.offerings.map((o) => o.name), ['Aerial site survey', 'Progress video']);
  assert.match(fresh.offerings[0].keywords, /aerial site survey/);
  assert.ok(fresh.searches.length > 0 && fresh.searches.every((s) => s.city === 'Jaipur' && s.provider === 'osm'));
  const existing = planFromProfile(p, { offerings: 4, searches: 9, cities: ['Delhi'] }, 'https://acme.test');
  assert.deepEqual([existing.offerings.length, existing.searches.length], [0, 0]);
  // no city on the website is not a reason to wait: offerings are still created (the
  // buying-intent searches are built from them) and the market falls back to the country
  const noCity = planFromProfile({ ...p, cities: [], regions: ['Rajasthan', 'India'] }, { offerings: 0, searches: 0, cities: [] }, 'https://acme.test');
  assert.equal(noCity.needs_cities, false);
  assert.equal(noCity.offerings.length, 2);
  assert.deepEqual(noCity.market, { scope: 'country', country: 'India' });
  assert.equal(fresh.market.scope, 'local');
});

test('server and app agree on what the free organisation search can list', () => {
  for (const s of ['CBSE schools', 'Real estate developers', 'hospitals', 'advertising agencies', 'mining companies', 'hotels', 'law firms', 'NGOs']) {
    assert.equal(onOpenStreetMap(s), onOsmApp(s), s);
  }
});
