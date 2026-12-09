import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, firstEmail, followupEmail, ruleIntent, safeAiReply, holdingReply, replyPrompt } from '../supabase/functions/autopilot/brain.ts';

const slots = [
  { label: 'Thu, 3 Dec, 11:00 am', iso: '2026-12-03T05:30:00.000Z' },
  { label: 'Thu, 3 Dec, 3:00 pm', iso: '2026-12-03T09:30:00.000Z' },
  { label: 'Fri, 4 Dec, 11:00 am', iso: '2026-12-04T05:30:00.000Z' },
];
const ctx = (over = {}) => ({
  settings: { company_name: 'PlinkMind', signer_name: 'Sawai Singh', website: 'https://plinkmind.world' },
  offerings: [{ id: 'o1', name: 'VR Lab', description: 'PlinkMind sets up VR labs for schools.', price_range: '₹3–6 lakh' }],
  faqs: [],
  opp: { title: 'Supply of VR lab for Govt. School, Barmer', url: 'https://eproc.rajasthan.gov.in/x', kind: null },
  offering: { id: 'o1', name: 'VR Lab', description: 'PlinkMind sets up VR labs for schools.' },
  slots, history: [], phoneKnown: false, bookingLink: 'https://app.example/chat?page=opp-1', ownerFacts: [],
  ...over,
});

test('"not right now, maybe in March" is later, not a refusal', () => {
  assert.equal(ruleIntent('Not right now, maybe in March we can discuss.', '', slots).intent, 'later');
  assert.equal(ruleIntent('Abhi nahi, baad mein baat karte hain', '', slots).intent, 'later');
});

test('a clear no is still not interested; remove me is unsubscribe', () => {
  assert.equal(ruleIntent('We are not interested, thanks.', '', slots).intent, 'not_interested');
  assert.equal(ruleIntent('Please remove me from your list', '', slots).intent, 'unsubscribe');
});

test('without AI, a question the bot cannot answer goes to the owner, with a holding reply', () => {
  const d = decide('What would the price be for 20 schools?', '', ctx(), null);
  assert.equal(d.intent, 'ask_owner');
  assert.match(d.reply, /confirm/i);
});

test('picking "2" books the second offered time', () => {
  const d = decide('2 works for me', '', ctx(), null);
  assert.equal(d.intent, 'book');
  assert.equal(d.slotIndex, 1);
});

test('AI answer with a price the owner gave is safe to send', () => {
  const c = ctx({ ownerFacts: ['For 20 schools the price is ₹48 lakh including training.'] });
  assert.equal(safeAiReply('For 20 schools it would be ₹48 lakh, including teacher training.', c), true);
  assert.equal(safeAiReply('For 20 schools it would be ₹99 lakh.', c), false);
  const d = decide('What is the price for 20 schools?', '', c, { intent: 'question', reply: 'For 20 schools it would be ₹48 lakh, including teacher training. Shall we set up a call?' });
  assert.equal(d.by, 'ai');
  assert.equal(d.intent, 'question');
});

test('unsafe AI answer to a question becomes ask_owner with the holding reply', () => {
  const d = decide('What is the price?', '', ctx(), { intent: 'question', reply: 'It is ₹12,000 per student.' });
  assert.equal(d.intent, 'ask_owner');
  assert.equal(d.reply, holdingReply(ctx()));
});

test('AI may book a time the client proposed (requested_iso)', () => {
  const d = decide('Can we talk Monday 4 pm?', '', ctx(), { intent: 'interested', reply: 'Monday 4 pm works, I will confirm shortly.', requested_time: 'Monday 4 pm', requested_iso: '2026-12-07T16:00:00+05:30' });
  assert.equal(d.requestedIso, '2026-12-07T10:30:00.000Z');
});

test('old AI intent "human" is treated as ask_owner', () => {
  const d = decide('Can you send the GeM listing?', '', ctx(), { intent: 'human', reply: 'Let me check with the team and get back to you today.' });
  assert.equal(d.intent, 'ask_owner');
});

test('first email: professional subject, greeting, call-to-action, no signature inside', () => {
  const m = firstEmail(ctx(), null);
  assert.ok(!/regarding your requirement/i.test(m.subject));
  assert.ok(m.subject.length <= 90);
  assert.match(m.paragraphs[0], /^(Dear|Hello)/);
  assert.equal(m.cta.url, 'https://app.example/chat?page=opp-1');
  assert.ok(!m.paragraphs.join('\n').includes('Regards'));
});

test('three different follow-ups; the last one closes politely', () => {
  const t = [1, 2, 3].map((n) => followupEmail(ctx(), n).paragraphs.join(' '));
  assert.equal(new Set(t).size, 3);
  assert.match(t[2], /last/i);
});

test('the prompt tells the AI the owner facts and the new intents', () => {
  const sys = replyPrompt(ctx({ ownerFacts: ['Delivery takes 6 weeks.'] }), 'When can you deliver?')[0].content;
  assert.match(sys, /Delivery takes 6 weeks/);
  assert.match(sys, /ask_owner/);
  assert.match(sys, /later/);
});

// ───────────── today's upgrades: tenders, personal first email, brochures ─────────────
import { isTender, personalPrompt, cleanPersonal } from '../supabase/functions/autopilot/brain.ts';

test('tenders are recognised by kind, words or portal', () => {
  assert.equal(isTender({ kind: 'tender', title: 'x', url: '' }), true);
  assert.equal(isTender({ title: 'NIT for supply of VR headsets', url: 'https://x.in' }), true);
  assert.equal(isTender({ title: 'VR lab', url: 'https://eproc.rajasthan.gov.in/nicgep/app' }), true);
  assert.equal(isTender({ title: 'Looking for a VR lab vendor', url: 'https://reddit.com/r/x' }), false);
  assert.equal(isTender({ kind: 'prospect', title: 'Govt School Barmer', url: 'https://school.in' }), false);
});

test('a tender gets a participation email, not a call request', () => {
  const m = firstEmail(ctx({ opp: { title: 'E-TENDER FOR SUPPLY OF VR LAB EQUIPMENT', url: 'https://eproc.rajasthan.gov.in/x', kind: 'tender' } }), null);
  const body = m.paragraphs.join(' ');
  assert.match(body, /participate/i);
  assert.match(body, /tender documents|submission/i);
  assert.ok(!/15-minute call/.test(body));
});

test('a personal first email uses the AI opening and why-us line', () => {
  const m = firstEmail(ctx(), { opening: 'I saw that your district is setting up labs in 20 government schools this year.', why: 'We have set up VR labs with teacher training, so schools can start using them from day one.' });
  assert.equal(m.paragraphs[1], 'I saw that your district is setting up labs in 20 government schools this year.');
  assert.equal(m.paragraphs[2], 'We have set up VR labs with teacher training, so schools can start using them from day one.');
});

test('personal lines with prices, links, greetings or flattery are dropped', () => {
  const bad = cleanPersonal({ opening: 'Dear Sir, we are the best.', why: 'Costs only ₹5 lakh, see www.x.com' });
  assert.equal(bad.opening, null); assert.equal(bad.why, null);
  assert.deepEqual(cleanPersonal('not json'), { opening: null, why: null, buyer: null, fit: null, reason: null });
  const ok = cleanPersonal({ opening: 'Your tender asks for 20 VR headsets with installation in Barmer schools.', why: 'Our VR Lab package covers headsets, content and on-site setup.' });
  assert.ok(ok.opening && ok.why);
});

test('the personal prompt gives the AI the facts about them and us, and asks for JSON', () => {
  const sys = personalPrompt(ctx({ opp: { title: 'VR lab for 20 schools', url: 'https://x.in', summary: 'District wants labs with training', org: 'DEO Barmer' } }));
  const all = sys.map((m) => m.content).join('\n');
  assert.match(all, /DEO Barmer/);
  assert.match(all, /VR Lab/);
  assert.match(all, /"opening"/);
});

test('the bot may send an offering\'s brochure link, never other links', () => {
  const c = ctx({ offerings: [{ id: 'o1', name: 'VR Lab', description: 'VR labs for schools.', link: 'https://drive.google.com/file/d/abc123/view' }] });
  assert.equal(safeAiReply('Here is our brochure: https://drive.google.com/file/d/abc123/view — shall we talk?', c), true);
  assert.equal(safeAiReply('See https://evil.example.com/offer for details.', c), false);
  assert.match(replyPrompt(c, 'Send me details')[0].content, /drive\.google\.com\/file\/d\/abc123/);
});

test('the email button carries the chatbot name, not "Talk to our team"', () => {
  const named = firstEmail(ctx({ settings: { company_name: 'PlinkMind', bot_signature: 'PlinkMind Sales Assistant' } }));
  assert.equal(named.cta.label, 'Chat with PlinkMind Sales Assistant');
  const unnamed = firstEmail(ctx({ settings: { company_name: 'PlinkMind' } }));
  assert.equal(unnamed.cta.label, 'Chat with PlinkMind Assistant');
  const tender = firstEmail(ctx({ settings: { company_name: 'PlinkMind', bot_signature: 'Maya' }, opp: { title: 'Tender for VR lab', url: 'https://x', kind: 'tender' } }));
  assert.equal(tender.cta.label, 'Chat with Maya');
  assert.equal(followupEmail(ctx({ settings: { company_name: 'PlinkMind', bot_signature: 'Maya' } }), 1).cta.label, 'Chat with Maya');
});

import { worthEmailing, contactProblem } from '../supabase/functions/autopilot/brain.ts';

test('first emails are short: under 90 words with a chat button', () => {
  for (const opp of [{ title: 'Need VR lab for 20 schools', url: 'https://x.in' }, { title: 'Tender for VR lab', url: 'https://x', kind: 'tender' }, { title: 'DPS Barmer', org: 'DPS Barmer', kind: 'prospect', url: 'https://dps.in' }]) {
    const m = firstEmail(ctx({ opp }), { opening: 'Your district plans VR labs in 20 government schools this year.', why: 'Our VR labs come with teacher training, so classes start in week one.' });
    const words = m.paragraphs.join(' ').split(/\s+/).length;
    assert.ok(words <= 90, `${words} words`);
    assert.match(m.cta.label, /^Chat with /);
    assert.ok(m.subject.length <= 70);
  }
});

test('the AI buyer check: non-buyers and weak fits are not emailed; no verdict means the match % decides', () => {
  const p = cleanPersonal({ buyer: false, fit: 80, reason: 'They sell VR headsets themselves.', opening: 'x', why: 'y' });
  assert.equal(worthEmailing(p).ok, false);
  assert.match(worthEmailing(p).why, /sell VR headsets/);
  assert.equal(worthEmailing(cleanPersonal({ buyer: true, fit: 20 })).ok, false);
  assert.equal(worthEmailing(cleanPersonal({ buyer: true, fit: 75 })).ok, true);
  assert.equal(worthEmailing(cleanPersonal({ buyer: 'true', fit: '55' })).ok, true);
  assert.equal(worthEmailing(null).ok, true);
  assert.equal(worthEmailing(cleanPersonal({ opening: 'x' })).ok, true);
  assert.equal(worthEmailing(p, 0).ok, true); // 0 turns the check off
});

test('genuine contacts only: no-reply, HR and portal inboxes are not emailed', () => {
  assert.match(contactProblem('noreply@school.in', { url: 'https://school.in' }), /no-reply/);
  assert.match(contactProblem('careers@school.in', { url: 'https://school.in' }), /department/);
  assert.match(contactProblem('hr.dept@school.in', { url: 'https://school.in' }), /department/);
  assert.match(contactProblem('support@gem.gov.in', { url: 'https://gem.gov.in/x' }), /portal/);
  assert.match(contactProblem('buyleads@indiamart.com', { url: 'https://x.in' }), /portal/);
  assert.equal(contactProblem('principal@dpsbarmer.in', { url: 'https://dpsbarmer.in' }), null);
  assert.equal(contactProblem('info@dpsbarmer.in', { url: 'https://dpsbarmer.in', kind: 'prospect' }), null);
  assert.equal(contactProblem('ravi.sharma@gmail.com', { url: 'https://reddit.com/r/x' }), null);
});

test('the personal prompt asks the AI to judge the buyer first', () => {
  const all = personalPrompt(ctx()).map((m) => m.content).join('\n');
  assert.match(all, /"buyer"/); assert.match(all, /"fit"/); assert.match(all, /competitor/);
});

test('greeting: a real first name, never "Dear Info," or "Dear Sir,"', () => {
  assert.equal(firstEmail(ctx({ opp: { title: 'x', url: 'https://x', contactName: 'ravi sharma' } })).paragraphs[0], 'Dear Ravi,');
  assert.equal(firstEmail(ctx({ opp: { title: 'x', url: 'https://x', contactName: 'Info Desk' } })).paragraphs[0], 'Dear Sir/Madam,');
  assert.equal(firstEmail(ctx({ opp: { title: 'x', url: 'https://x' } })).paragraphs[0], 'Dear Sir/Madam,');
});
