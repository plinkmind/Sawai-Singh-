import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractContact, computeScore } from '../supabase/functions/chat/bot.ts';
import { ruleTemperature, makeIcs } from '../supabase/functions/_shared/extras.ts';
import { parseJsonLoose } from '../supabase/functions/_shared/ai.ts';

test('chatbot picks up phone and email from what visitors type', () => {
  assert.deepEqual(extractContact('my number is 98290 12345'), { phone: '9829012345' });
  assert.deepEqual(extractContact('+91-98290-12345'), { phone: '+919829012345' });
  assert.equal(extractContact('mail me at Ravi.K@School.in please').email, 'ravi.k@school.in');
  assert.deepEqual(extractContact('we have 300 students'), {});
});

test('lead score adds up and caps at 100', () => {
  assert.equal(computeScore({}), 0);
  assert.equal(computeScore({ interest: 'vr', name: 'A', phone: '1', organization: 'X', event_id: 'e', stage: 'demo_booked' }), 100);
  assert.equal(computeScore({ email: 'a@b.in' }), 30);
});

test('rule temperature', () => {
  const now = Date.parse('2026-11-12T10:00:00Z');
  const ago = (d) => new Date(now - d * 86400000).toISOString();
  assert.equal(ruleTemperature({ stage: 'demo_booked' }, ago(2), now).temperature, 'hot');
  assert.equal(ruleTemperature({ stage: 'proposal' }, ago(20), now).temperature, 'warm');
  assert.equal(ruleTemperature({ stage: 'qualified', phone: '1' }, ago(1), now).temperature, 'hot');
  assert.equal(ruleTemperature({ stage: 'qualified' }, ago(1), now).temperature, 'cold');
  assert.equal(ruleTemperature({ stage: 'new' }, null, now).temperature, 'cold');
});

test('calendar invite is valid-looking and escapes text', () => {
  const ics = makeIcs({ uid: 'u1', startIso: '2026-11-20T05:30:00Z', title: 'Demo; VR, lab', description: 'Line1\nLine2', organizer: 'sales@plinkmind.world', attendee: 'p@school.in' });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /DTSTART:20261120T053000Z/);
  assert.match(ics, /DTEND:20261120T060000Z/);
  assert.match(ics, /SUMMARY:Demo\\; VR\\, lab/);
  assert.match(ics, /DESCRIPTION:Line1\\nLine2/);
});

test('parseJsonLoose handles fenced and chatty model output', () => {
  assert.deepEqual(parseJsonLoose('```json\n{"fit":"yes"}\n```'), { fit: 'yes' });
  assert.deepEqual(parseJsonLoose('Sure! {"a":1} hope that helps'), { a: 1 });
  assert.equal(parseJsonLoose('no json'), null);
  assert.equal(parseJsonLoose('{broken'), null);
});
