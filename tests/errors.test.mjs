import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainError, groupProblems } from '../src/finder/errors.js';
import { wantedSources } from '../supabase/functions/finder/auto.ts';
import { marketOf } from '../supabase/functions/finder/intent.ts';

test('source errors are explained in plain words, and say whose problem it is', () => {
  const closed = plainError('error sending request from 10.32.103.185:49968 for https://eprocure.gov.in/x (164.100.78.245:443): client error (SendRequest): connection closed before message completed');
  assert.equal(closed.who, 'site');
  assert.doesNotMatch(closed.say, /10\.32|SendRequest/);
  assert.equal(plainError('Page answered 500').who, 'site');
  assert.equal(plainError('Web search (Serper) answered 403: Unauthorized — check the Serper API key').who, 'key');
  assert.equal(plainError('Web search (Serper) answered 400: Not enough credits').who, 'key');
  assert.equal(plainError('Page answered 404').who, 'setup');
  assert.equal(plainError(''), null);
  const g = groupProblems([{ name: 'A', last_error: 'Page answered 500' }, { name: 'B', last_error: 'Page answered 502' }, { name: 'C', last_error: 'Page answered 404' }, { name: 'D' }]);
  assert.deepEqual(g.map((x) => x.sources), [['A', 'B'], ['C']]);
});

test('with many offerings every one still gets searches (the cap is shared fairly)', () => {
  const offerings = Array.from({ length: 12 }, (_, i) => ({ id: `o${i}`, name: `Offering ${i}`, keywords: `alpha ${i}, beta ${i}, gamma ${i}` }));
  const all = wantedSources(offerings, marketOf({}), { web: true });
  assert.equal(all.length, 90);
  const per = offerings.map((o) => all.filter((s) => s.offering_id === o.id));
  assert.ok(per.every((l) => l.length >= 7), JSON.stringify(per.map((l) => l.length)));
  // each has at least a news search, Google News, Freelancer and a web search
  for (const l of per) for (const p of ['bing:', 'gnews:', 'freelancer:', 'web:']) assert.ok(l.some((s) => s.auto_key.startsWith(p)), p);
});
