import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emailHints, pct } from '../src/lib/emailStats.js';

test('pct rounds and never divides by zero', () => {
  assert.equal(pct(1, 3), 33);
  assert.equal(pct(5, 0), 0);
  assert.equal(pct('2', '4'), 50);
});

const has = (hints, word) => hints.some((h) => h.text.toLowerCase().includes(word));

test('tracking off is flagged as a warning', () => {
  const h = emailHints({ sent: 10 }, [], false);
  assert.ok(h[0].warn && has(h, 'open tracking'));
});

test('high bounces, low opens and low replies each get advice', () => {
  const t = { sent: 100, bounced: 9, contacted: 80, replied: 1, booked: 0 };
  const steps = [{ step: 'first', sent: 80, opened: 8 }];
  const h = emailHints(t, steps, true);
  assert.ok(has(h, 'bounced'));
  assert.ok(has(h, 'open the first email'));
  assert.ok(has(h, 'reply'));
});

test('replies without bookings point to the Inbox', () => {
  const h = emailHints({ sent: 40, contacted: 40, replied: 10, booked: 1 }, [{ step: 'first', sent: 40, opened: 20 }], true);
  assert.ok(has(h, 'inbox'));
});

test('healthy numbers → one calm message; small samples → no false alarms', () => {
  assert.equal(emailHints({ sent: 50, contacted: 50, replied: 10, booked: 5 }, [{ step: 'first', sent: 50, opened: 30 }], true).length, 1);
  assert.ok(!has(emailHints({ sent: 5, bounced: 3, contacted: 5 }, [], true), 'bounced'), 'under 20 emails is too few to judge');
  assert.deepEqual(emailHints({ sent: 0 }, [], true), []);
});
