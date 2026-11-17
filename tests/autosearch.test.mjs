// Organisation searches built from the offerings by themselves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wantedSearches, searchKey, directoriesFor, customersFor } from '../supabase/functions/finder/autosearch.ts';

const vr = { id: 'o1', name: 'VR lab', category: 'Education VR', target_customers: 'schools, museums' };
const drone = { id: 'o2', name: 'Drone survey', category: 'Drone', target_customers: '' };
const keys = { serper: true, google: false, apollo: false };

test('India: the free map for kinds it knows, Serper maps for the rest', () => {
  const { searches } = wantedSearches([vr, drone], { scope: 'local', country: 'India', cities: ['Jaipur'] }, keys);
  const by = Object.fromEntries(searches.map((s) => [s.query, s.provider]));
  assert.equal(by.schools, 'osm');
  assert.equal(by.museums, 'osm');
  assert.equal(by['mining companies'], 'serper');        // drone's customers come from its category
  assert.ok(searches.every((s) => s.auto && s.city === 'Jaipur'));
});

test('Canada, country-wide: directories in the main cities, spread over all Canadian directories', () => {
  const { searches } = wantedSearches([vr], { scope: 'country', country: 'Canada', cities: [] }, keys);
  assert.ok(searches.length > 0 && searches.every((s) => s.provider === 'directory' && s.country === 'ca'));
  assert.deepEqual([...new Set(searches.map((s) => s.city))].sort(), ['Montreal', 'Toronto', 'Vancouver']);
  assert.ok(new Set(searches.map((s) => s.directory)).size >= 3);
  assert.ok(searches.length <= 9);                       // paid searches are capped
});

test('without a Serper key abroad nothing paid is set up, and it says why', () => {
  const r = wantedSearches([vr], { scope: 'country', country: 'Germany', cities: [] }, { serper: false, google: false, apollo: false });
  assert.equal(r.searches.length, 0);
  assert.match(r.note, /Serper key/);
  assert.equal(wantedSearches([vr], { scope: 'worldwide', country: null, cities: [] }, keys).searches.length, 0);
});

test('B2B customers in Germany go to wlw.de first; Apollo adds decision makers', () => {
  assert.equal(directoriesFor('Germany', 'machine manufacturers')[0].id, 'wlw');
  assert.equal(directoriesFor('UAE', 'hotels')[0].id, 'yellowpages_uae');
  const { searches } = wantedSearches([{ ...vr, target_customers: 'machine manufacturers' }], { scope: 'local', country: 'Germany', cities: ['Munich'] }, { serper: true, apollo: true, decisionMakers: ['Managing Director', 'Head of Training'] });
  assert.equal(searches[0].directory, 'wlw');
  const apollo = searches.find((s) => s.provider === 'apollo');
  assert.equal(apollo.titles, 'Managing Director, Head of Training');
  assert.equal(apollo.city, 'Munich');
});

test('the same search keeps the same key, so it keeps its schedule', () => {
  const a = wantedSearches([vr], { scope: 'local', country: 'United Kingdom', cities: ['Leeds'] }, keys).searches;
  const b = wantedSearches([vr], { scope: 'local', country: 'UK', cities: ['Leeds'] }, keys).searches;
  assert.deepEqual(a.map((s) => searchKey(s)), b.map((s) => searchKey(s)));
  assert.deepEqual(customersFor({ target_customers: 'Hospitals; clinics and labs' }, true), ['Hospitals', 'clinics', 'labs']);
});
