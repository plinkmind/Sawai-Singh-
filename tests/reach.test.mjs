import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waNumber, waTemplate, reengageEmail, callScriptPrompt, cleanCallScript, firstName } from '../supabase/functions/autopilot/reach.ts';

const ctx = (over = {}) => ({
  settings: { company_name: 'PlinkMind', signer_name: 'Sawai Singh' },
  offerings: [{ id: 'o1', name: 'VR Lab', description: 'PlinkMind sets up VR labs for schools.' }],
  faqs: [],
  opp: { title: 'Supply of VR lab for Govt. School, Barmer', url: 'https://x.example', kind: null, contactName: 'Ravi Kumar' },
  offering: { id: 'o1', name: 'VR Lab', description: 'PlinkMind sets up VR labs for schools.' },
  slots: [], history: [], phoneKnown: true, bookingLink: 'https://app.example/chat?page=opp-1', ownerFacts: [],
  ...over,
});

test('Indian mobile numbers become WhatsApp numbers, in any common spelling', () => {
  assert.equal(waNumber('98290 12345'), '919829012345');
  assert.equal(waNumber('+91-98290-12345'), '919829012345');
  assert.equal(waNumber('09829012345'), '919829012345');
  assert.equal(waNumber('919829012345'), '919829012345');
  assert.equal(waNumber('Mob: 98290 12345, Off: 0141-2222222'), '919829012345');
});

test('landlines, short numbers and junk are not WhatsApp numbers', () => {
  assert.equal(waNumber('0141-2222222'), null);
  assert.equal(waNumber('12345'), null);
  assert.equal(waNumber(''), null);
  assert.equal(waNumber(null), null);
  assert.equal(waNumber('1800 180 1234'), null);
});

test('a foreign number written with + and country code is kept', () => {
  assert.equal(waNumber('+44 7911 123456'), '447911123456');
  assert.equal(waNumber('+1 (415) 555-0100'), '14155550100');
});

test('the WhatsApp template has the name and the topic as {{1}} and {{2}}', () => {
  const p = waTemplate('plinkmind_intro', 'en', ['Ravi', 'VR Lab']);
  assert.equal(p.type, 'template');
  assert.equal(p.template.name, 'plinkmind_intro');
  assert.equal(p.template.language.code, 'en');
  assert.deepEqual(p.template.components[0].parameters.map((x) => x.text), ['Ravi', 'VR Lab']);
});

test('template values never carry new lines or long text (WhatsApp refuses them)', () => {
  const p = waTemplate('t', 'en', ['A\nB', 'x'.repeat(500)]);
  const [a, b] = p.template.components[0].parameters.map((x) => x.text);
  assert.equal(a, 'A B');
  assert.ok(b.length <= 60);
});

test('first name: a real name, otherwise a polite word', () => {
  assert.equal(firstName('Ravi Kumar'), 'Ravi');
  assert.equal(firstName('Dr. Meena Sharma'), 'Meena');
  assert.equal(firstName(null), 'there');
  assert.equal(firstName('info@school.in'), 'there');
  assert.equal(firstName('The Principal'), 'there');
});

test('the re-engage email is short, new, and offers a call', () => {
  const m = reengageEmail(ctx());
  const text = m.paragraphs.join(' ');
  assert.match(text, /VR Lab|VR lab/);
  assert.doesNotMatch(text, /last note|fill your inbox/i);
  assert.equal(m.cta.label, 'Chat with PlinkMind Assistant');
  assert.ok(text.split(/\s+/).length < 110);
});

test('the call script prompt includes what we sell and the opportunity, and asks for plain text', () => {
  const msgs = callScriptPrompt(ctx());
  const all = msgs.map((m) => m.content).join('\n');
  assert.match(all, /VR Lab/);
  assert.match(all, /Barmer/);
  assert.match(all, /PlinkMind/);
});

test('a call script is kept only when it is reasonable', () => {
  const ok = 'Opening: Hello, this is Sawai from PlinkMind.\nAsk: Who handles the VR lab purchase?\nIf busy: When can I call back?';
  assert.equal(cleanCallScript(ok), ok);
  assert.equal(cleanCallScript(''), null);
  assert.equal(cleanCallScript('x'.repeat(3000)), null);
  assert.equal(cleanCallScript('Visit https://evil.example now'), null);
});
