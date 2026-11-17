// Business directories: what is searched, which results are single businesses, and the names kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DIRECTORIES, directoryById, directoryQuery, listingName, sameBusiness, NOT_OWN_SITE } from '../supabase/functions/finder/directories.ts';
import { DIRECTORIES as UI } from '../src/finder/directories.js';
import { findPhones } from '../supabase/functions/finder/prospects.ts';

test('the screen and the server offer the same directories, and none that forbid marketing use', () => {
  assert.deepEqual(UI.map((d) => d.id), DIRECTORIES.map((d) => d.id));
  assert.deepEqual(UI.map((d) => d.gl), DIRECTORIES.map((d) => d.gl));
  assert.ok(!DIRECTORIES.some((d) => /dmcc/i.test(d.id + d.domains.join())));
  for (const d of DIRECTORIES) assert.ok(NOT_OWN_SITE.test(d.domains[0]), `${d.domains[0]} counted as an own website`);
});

test('the search stays on the directory', () => {
  assert.equal(directoryQuery(directoryById('yell'), 'architects', 'Leeds'), 'site:yell.com architects Leeds');
  assert.equal(directoryQuery(directoryById('yellowpages_uae'), 'interior designers', 'Dubai'), '(site:yellowpages-uae.com OR site:yellowpages.ae) interior designers Dubai');
});

test('keeps business names, skips list and category pages', () => {
  const yelp = directoryById('yelp_ca');
  assert.equal(listingName('Smile Dental Studio - Toronto, ON - Yelp', 'https://www.yelp.ca/biz/smile-dental-studio-toronto', yelp), 'Smile Dental Studio');
  assert.equal(listingName('THE BEST 10 Dentists in Toronto, ON - Updated 2026', 'https://www.yelp.ca/search?find_desc=dentists', yelp), null);
  assert.equal(listingName('Smile Dental Studio - Yelp', 'https://www.yelp.ca/search?x', yelp), null);      // not a /biz/ page
  const yp = directoryById('yellowpages_us');
  assert.equal(listingName('Acme Plumbing Co in Austin, TX | Yellow Pages', 'https://www.yellowpages.com/austin-tx/mip/acme-plumbing-co-123', yp), 'Acme Plumbing Co');
  assert.equal(listingName('Plumbers in Austin, TX - Yellow Pages', 'https://www.yellowpages.com/austin-tx/plumbers', yp), null);
  const gs = directoryById('gelbeseiten');
  assert.equal(listingName('Müller Architekten GmbH - Bewertungen, Telefonnummer - Gelbe Seiten', 'https://www.gelbeseiten.de/gsbiz/abc', gs), 'Müller Architekten GmbH');
  assert.equal(listingName('Top 10 Schools near me', 'https://www.dlook.com.au/x', directoryById('dlook')), null);
});

test('matches the same business under slightly different names', () => {
  assert.equal(sameBusiness('Smile Dental Studio', 'Smile Dental Studio Inc.'), true);
  assert.equal(sameBusiness('Müller Architekten GmbH', 'Architekturbüro Müller'), false);
  assert.equal(sameBusiness('Acme Plumbing Co', 'Best Plumbing Austin'), false);
});

test('finds phone numbers outside India too', () => {
  const html = '<a href="tel:+14165550100">Call</a> Office: +44 20 7946 0958 · Dubai +971 4 123 4567 · Indian 98290 12345';
  const p = findPhones(html);
  for (const n of ['+14165550100', '+442079460958', '+97141234567', '9829012345']) assert.ok(p.includes(n), `${n} in ${p}`);
});
