// The chatbot: no dead ends after "book a call", one booking per visitor (a second one
// moves the first), and an AI model that leads the talk while the rules keep the booking right.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BTN, botTurn, aiShouldHandle, parseAiTurn, applyAiTurn, aiSystemPrompt } from '../supabase/functions/chat/bot.ts';

const slots = [{ label: 'Tue, 17 Nov, 3:00 pm', iso: '2026-11-17T09:30:00.000Z' }, { label: 'Tue, 17 Nov, 5:00 pm', iso: '2026-11-17T11:30:00.000Z' }];
const K = (extra = {}) => ({
  settings: { company_name: 'Example Co' }, slots, events: [], faqs: [],
  offerings: [{ id: 'o1', name: 'VR lab', description: 'Immersive science lab for schools', price_range: '₹4–6 lakh' }, { id: 'o2', name: 'Drone survey' }],
  ...extra,
});
const known = { id: 'l1', name: 'Asha Rao', phone: '9829012345', organization: 'Greenfield School' };

test('"book a call" with nothing known asks for the name first', () => {
  const r = botTurn('book call', {}, null, K());
  assert.equal(r.state.step, 'ask_name');
  assert.equal(r.state.goal, 'callback');
});

test('after booking, the bot keeps the conversation going and saves the answer', () => {
  const r1 = botTurn('book a call', {}, known, K());
  assert.equal(r1.state.step, 'ask_time');
  const r2 = botTurn(slots[0].label, r1.state, known, K());
  assert.deepEqual(r2.booking, { iso: slots[0].iso, label: slots[0].label, kind: 'callback' });
  assert.match(r2.replies[0].content, /^Booked ✅/);
  assert.equal(r2.state.step, 'ask_need');
  assert.match(r2.replies[1].content, /what would you like to discuss/);
  const r3 = botTurn('Lab for 400 students, Jaipur, before March', r2.state, known, K());
  assert.equal(r3.leadPatch.requirement_append, 'Lab for 400 students, Jaipur, before March');
  assert.equal(r3.state.step, 'menu');
  // someone who already told us what they need gets a lighter question
  const r4 = botTurn(slots[0].label, r1.state, { ...known, requirement: 'VR lab' }, K());
  assert.equal(r4.state.step, 'menu');
  // Skip ends politely
  assert.equal(botTurn(BTN.skip, r2.state, known, K()).leadPatch.requirement_append, undefined);
});

test('a visitor with a call already booked is offered to move it, not to book a second one', () => {
  const k = K({ booked: { id: 'c1', label: 'Tue, 17 Nov, 3:00 pm (India time)' } });
  const r1 = botTurn('can you call me', {}, known, k);
  assert.match(r1.replies[0].content, /already have a call/);
  assert.equal(r1.booking, undefined);
  const r2 = botTurn(BTN.move, r1.state, known, k);
  assert.equal(r2.state.step, 'ask_time');
  const r3 = botTurn(slots[1].label, r2.state, known, k);
  assert.equal(r3.booking.replaces, 'c1');
  assert.match(r3.replies[0].content, /^Moved ✅/);
  // "reschedule" goes straight to the new times
  assert.equal(botTurn('please reschedule', {}, known, k).state.step, 'ask_time');
});

test('the AI handles free text only, never buttons or form answers', () => {
  const k = K();
  assert.equal(aiShouldHandle('Do you do labs for colleges too?', {}, k), true);
  assert.equal(aiShouldHandle(BTN.call, {}, k), false);
  assert.equal(aiShouldHandle('VR lab', {}, k), false);
  assert.equal(aiShouldHandle('Asha', { step: 'ask_name' }, k), false);
});

test('the AI answer is read safely', () => {
  const t = parseAiTurn('Sure: {"reply":"Yes, we do colleges too. How many students?","action":"none","offering":1,"lead":{"organization":"MNIT","city":null}}');
  assert.equal(t.action, 'none');
  assert.equal(t.offering, 1);
  assert.deepEqual(t.lead, { name: undefined, organization: 'MNIT', city: undefined, requirement: undefined, budget: undefined, timeline: undefined });
  assert.equal(parseAiTurn('{"reply":"see https://x.test","action":"none"}'), null);
  assert.equal(parseAiTurn('no json'), null);
  assert.equal(parseAiTurn('{"reply":"ok","action":"launch_rockets"}').action, 'none');
});

test('the AI leads; booking still follows the fixed steps', () => {
  const k = K();
  const talk = applyAiTurn({ reply: 'Yes! Which city are you in?', action: 'none', offering: 1, lead: { organization: 'MNIT', requirement: 'VR lab for 2 classrooms', budget: '5 lakh' } }, 'need vr lab for 2 classrooms', {}, null, k);
  assert.equal(talk.handoff, false);
  assert.deepEqual(talk.replies[0].options, [BTN.demo, BTN.call, BTN.all]);
  assert.equal(talk.leadPatch.organization, 'MNIT');
  assert.equal(talk.leadPatch.offering_id, 'o1');
  assert.equal(talk.leadPatch.requirement_append, 'VR lab for 2 classrooms');
  assert.equal(talk.leadPatch.notes_append, 'Budget: 5 lakh');

  const book = applyAiTurn({ reply: 'Happy to set that up.', action: 'book_call', offering: null, lead: {} }, 'let us talk', {}, null, k);
  assert.equal(book.replies.length, 2);
  assert.equal(book.state.step, 'ask_name');      // the rules take over for name, phone and time
  const booked = applyAiTurn({ reply: 'Sure.', action: 'book_call', offering: null, lead: {} }, 'call me', {}, known, K({ booked: { id: 'c1', label: 'x' } }));
  assert.match(booked.replies[0].content, /already have a call/);

  const human = applyAiTurn({ reply: 'Of course.', action: 'human', offering: null, lead: {} }, 'I want a person', {}, null, k);
  assert.equal(human.handoff, true);
  // never overwrites what is already known
  assert.equal(applyAiTurn({ reply: 'Hi', action: 'none', offering: null, lead: { name: 'Someone Else' } }, 'hi', {}, known, k).leadPatch.name, undefined);
});

test('the AI is told the facts and what is already known', () => {
  const p = aiSystemPrompt(K({ booked: { id: 'c1', label: 'Tue 3 pm' } }), known);
  assert.match(p, /1\. VR lab: Immersive science lab/);
  assert.match(p, /Price: ₹4–6 lakh/);
  assert.match(p, /name: Asha Rao/);
  assert.match(p, /already has a call booked: Tue 3 pm/);
  assert.match(p, /never ask for those yourself/);
});
