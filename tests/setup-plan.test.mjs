import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planSearches, onOpenStreetMap, CUSTOMER_IDEAS, citiesOf, searchTerms as appTerms } from '../src/finder/setupPlan.js';
import { searchTerms as serverTerms } from '../supabase/functions/finder/intent.ts';
import { osmKindsFor } from '../supabase/functions/finder/prospects.ts';

test('planSearches: one search per customer type × city, no duplicates', () => {
  const { searches, cities } = planSearches(
    [{ id: 'o1', name: 'XR labs', target_customers: 'Schools, Colleges, schools' }],
    'Jaipur, Delhi',
  );
  assert.deepEqual(cities, ['Jaipur', 'Delhi']);
  const keys = searches.map((s) => `${s.query.toLowerCase()}|${s.city}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(searches.length, 4);
  assert.ok(searches.every((s) => s.provider === 'osm' && s.offering_id === 'o1'));
});

test('planSearches: inactive offerings are skipped, unmappable types reported', () => {
  const { searches, skipped } = planSearches(
    [
      { id: 'a', name: 'Old', active: false, target_customers: 'Schools' },
      { id: 'b', name: 'Mining VR', target_customers: 'Mining companies' },
    ],
    'Jaipur',
  );
  assert.equal(searches.length, 0);
  assert.deepEqual(skipped, ['Mining companies']);
});

test('planSearches caps the total at 40', () => {
  const offerings = Array.from({ length: 10 }, (_, i) => ({ id: `o${i}`, name: `O${i}`, target_customers: 'Schools, Colleges, Hospitals, Hotels' }));
  const { searches } = planSearches(offerings, 'Jaipur, Delhi, Mumbai, Pune, Kota, Ajmer, Udaipur, Jodhpur');
  assert.ok(searches.length <= 40);
});

test('citiesOf keeps at most 8', () => {
  assert.equal(citiesOf('Jaipur, Delhi, Mumbai, Pune, Kota, Ajmer, Udaipur, Jodhpur, Bikaner, Alwar').length, 8);
});

// The browser decides which customer types go to OpenStreetMap; the server
// decides what to look for. If they disagree, Get started creates searches
// that silently return nothing.
test('browser OSM words and server OSM_KINDS agree', () => {
  const phrases = Object.values(CUSTOMER_IDEAS).flat();
  const mismatched = phrases.filter((p) => onOpenStreetMap(p) !== osmKindsFor(p).length > 0);
  assert.deepEqual(mismatched, [], `fix setupPlan.js OSM_WORDS or prospects.ts OSM_KINDS for: ${mismatched.join(', ')}`);
});

// The old behaviour: no city → no searches at all, so nothing was ever found.
test('planSearches: without any city there are still buying-intent searches', () => {
  const { searches, intent } = planSearches([
    { id: 'a', name: 'VR lab (K-12)', keywords: 'vr lab, immersive learning', target_customers: 'Schools' },
    { id: 'b', name: 'Payroll software' },
    { id: 'c', name: 'Old', active: false },
  ], '');
  assert.equal(searches.length, 0); // organisation lists do need a city
  assert.deepEqual(intent.map((i) => i.term), ['vr lab', 'immersive learning', 'payroll software']);
});

test('browser and server build the same search words for an offering', () => {
  for (const o of [{ name: 'VR lab (K-12)', keywords: 'VR Lab, immersive learning; smart class' }, { name: 'Drone survey & mapping' }, { name: 'AI', keywords: '' }]) {
    assert.deepEqual(appTerms(o), serverTerms(o), o.name);
  }
});
