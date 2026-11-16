// The direct-source catalogue is edited by hand (src/finder/catalog.js), so a
// typo there must fail here instead of showing up as a source that silently finds nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG, GROUPS, sourceRow, savedFor, ownSources, needOf } from '../src/finder/catalog.js';
import { fillTimeWindow } from '../supabase/functions/finder/api.ts';

test('every catalogue entry is complete and readable by the finder', () => {
  const groups = new Set(GROUPS.map((g) => g.id));
  assert.equal(new Set(CATALOG.map((e) => e.id)).size, CATALOG.length, 'two entries share an id');
  for (const e of CATALOG) {
    assert.match(e.id, /^[a-z0-9_-]+$/, e.id);
    assert.ok(groups.has(e.group), `${e.id}: unknown group "${e.group}"`);
    assert.ok(e.name?.length >= 3 && e.about?.length >= 10, `${e.id}: needs a name and a one-line "about"`);
    assert.ok(['page', 'feed', 'api'].includes(e.type), `${e.id}: type must be page, feed or api`);
    assert.match(e.url, /^https:\/\/[^/]+\.[^/]+/, `${e.id}: the address must start with https://`);
    if (e.type === 'api') {
      const auth = e.api?.auth ?? 'header';
      assert.equal(!!e.key, auth !== 'none', `${e.id}: an API that needs a key must have key: { label, help }, and one that doesn't must have auth: 'none'`);
      if ((e.api?.method ?? 'GET') === 'POST') assert.doesNotThrow(() => JSON.parse(e.api.body.replace('{query}', 'x')), `${e.id}: POST body is not JSON`);
    } else {
      assert.equal(e.key, undefined, `${e.id}: only API sources can ask for a key`);
    }
    // account details asked for by key.extra must have their place in the address, and nothing else may be left unfilled
    const extra = Object.fromEntries((e.key?.extra ?? []).map((f) => [f.name, 'x1']));
    for (const f of e.key?.extra ?? []) assert.ok(e.url.includes(`{${f.name}}`), `${e.id}: {${f.name}} is missing from the address`);
    const row = sourceRow(e, extra);
    const left = (fillTimeWindow(row.url) + (e.api?.body ?? '')).replace(/\{query\}/g, '').match(/\{[a-z_]+\}/g);
    assert.equal(left, null, `${e.id}: unknown {token} ${left} in the address`);
    assert.ok(['free', 'key', 'account'].includes(needOf(e)));
    assert.ok(['webpage', 'rss', 'api'].includes(row.kind) && row.preset === e.id && row.active === true);
  }
});

test('saved sources are matched to their catalogue row; the rest are "your own"', () => {
  const cppp = CATALOG.find((e) => e.id === 'cppp');
  const indiamart = CATALOG.find((e) => e.id === 'indiamart');
  const rows = [
    { id: 1, preset: 'cppp', kind: 'webpage' },
    { id: 2, preset: 'api', kind: 'api', api: { template: 'indiamart' } }, // connected before the catalogue existed
    { id: 3, preset: 'any', kind: 'webpage', url: 'https://x.test' },
    { id: 4, auto: true, kind: 'rss' },
  ];
  assert.equal(savedFor(cppp, rows).id, 1);
  assert.equal(savedFor(indiamart, rows).id, 2);
  assert.deepEqual(ownSources(rows).map((r) => r.id), [3]);
});

test('date tokens in API addresses are filled in each platform\'s own format', () => {
  const now = Date.UTC(2026, 10, 16, 5, 0, 0); // 16 Nov 2026, 10:30 India time
  assert.equal(fillTimeWindow('a?f={from_ymd}&t={to_ymd}', now), 'a?f=2026-11-15&t=2026-11-16');
  assert.equal(fillTimeWindow('a?f={from_us}&t={to_us}', now), 'a?f=10%2F17%2F2026&t=11%2F16%2F2026');
  assert.equal(fillTimeWindow('a?u={since_iso}', now), 'a?u=2026-11-09T05%3A00%3A00');
  assert.match(fillTimeWindow('a?s={from_ist}', now), /^a\?s=14-Nov-202610%3A30%3A00$/);
});
