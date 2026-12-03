// Runs stop and report before Supabase stops the worker (150 s on the Free plan).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deadline, workerLeft } from '../supabase/functions/_shared/deadline.ts';

test('a deadline never goes past the worker\'s own end, minus time to save and report', () => {
  const left = workerLeft();
  assert.ok(left <= 125000 && left > 120000, `worker time left ${left}`);
  const d = deadline();                       // no budget: whatever the worker has left
  assert.ok(Math.abs(d.left() - left) < 50);
  assert.ok(deadline(30000).left() <= 30000);  // a shorter budget wins
  assert.ok(deadline(10 * 60000).left() <= left); // a longer one can't pass the worker's end
  assert.equal(deadline(5000).enough(10000), false);
  assert.equal(deadline().enough(60000), true);
});

test('the long loops all check the clock before starting more work', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../supabase/functions/${f}`, import.meta.url), 'utf8');
  const finder = read('finder/index.ts');
  for (const re of [/dl\.enough\(50000\); b \+= 4/, /dueProspectSearch\(dl\)/, /!dl\.enough\(60000\)\) break/, /clock\(\)\.enough\(40000\)/, /clock\(\)\.enough\(45000\)/, /clock\(\)\.enough\(25000\)/]) assert.match(finder, re);
  assert.equal((finder.match(/if \(!dl\.enough\((15000|30000)\)\) \{ partial = true; break; \}/g) ?? []).length, 4); // apollo, osm, directory, maps
  assert.doesNotMatch(finder, /Date\.now\(\) - started/);
  const auto = read('autopilot/index.ts');
  assert.equal((auto.match(/const dl = deadline\(\)/g) ?? []).length, 6);   // new emails, follow-ups, lead scoring, Gmail replies, WhatsApp, re-engage
  assert.match(read('orchestrator/index.ts'), /deadlineMs: Math\.min\(70000, dl\.left\(\) - 45000\)/);
  assert.match(read('_shared/tasks.ts'), /addEventListener\("beforeunload"/);
});

test('big pages stop downloading at the limit', async () => {
  const { readCapped } = await import('../supabase/functions/finder/http.ts');
  const big = new Response('x'.repeat(5_000_000));
  const r = await readCapped(big, 1_500_000);
  assert.equal(r.cut, true);
  assert.ok(r.text.length >= 1_500_000 && r.text.length < 1_600_000);
  const small = await readCapped(new Response('héllo'), 1000);
  assert.deepEqual(small, { text: 'héllo', cut: false });
});
