// The Sales Manager's rules and the Assistant's daily summary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { managerItems, sourceVerdicts, scoreAdvice, briefText, oneLine, briefDue, istClock, waNumber } from '../supabase/functions/notify/briefing.ts';
import { AGENTS, DEFAULT_MINUTES } from '../src/lib/agents.js';
import { readFileSync } from 'node:fs';

const NOW = Date.UTC(2026, 10, 16, 6, 0, 0); // 16 Nov 2026, 11:30 India time
const ago = (h) => new Date(NOW - h * 3600000).toISOString();
const ahead = (h) => new Date(NOW + h * 3600000).toISOString();
const empty = { leads: [], opportunities: [], calls: [], conversations: [], agents: [], sources: [] };

test('manager: an empty or healthy pipeline raises nothing', () => {
  assert.deepEqual(managerItems(empty, NOW), []);
  assert.deepEqual(managerItems({ ...empty,
    leads: [{ stage: 'qualified', temperature: 'hot', updated_at: ago(5), assigned_to: 'a@x.in' }],
    calls: [{ status: 'scheduled', scheduled_at: ahead(3), meet_url: 'https://meet' }],
    conversations: [{ unread: true, status: 'bot', last_message_at: ago(1) }],
  }, NOW), []);
});

test('manager: raises what needs a person, urgent first, counting real rows', () => {
  const items = managerItems({
    leads: [
      { name: 'Asha', stage: 'qualified', temperature: 'warm', updated_at: ago(72), assigned_to: null },
      { name: 'Won one', stage: 'won', temperature: 'hot', updated_at: ago(200) },
      { name: 'Fresh', stage: 'new', temperature: 'cold', updated_at: ago(100) },
    ],
    opportunities: [
      { title: 'VR lab tender', status: 'new', match_score: 80, deadline: ahead(48) },
      { title: 'Weak', status: 'new', match_score: 40, deadline: ahead(48) },
      { title: 'Already answered', status: 'contacted', match_score: 90, deadline: ahead(24) },
      { title: 'No contact', status: 'new', match_score: 75, contact_status: 'not_found' },
    ],
    calls: [{ name: 'Ravi', status: 'requested' }, { name: 'Meera', status: 'scheduled', scheduled_at: ahead(5), meet_url: null }],
    conversations: [{ unread: true, status: 'human', last_message_at: ago(6) }],
    agents: [{ kind: 'sales_rep', status: 'waiting', waiting_for: 'Connect email' }],
    sources: [], rolesOn: true,
  }, NOW);
  const kinds = items.map((i) => i.kind);
  assert.deepEqual(kinds.slice(0, 4).sort(), ['call_requests', 'leads_cold', 'tenders_closing', 'unanswered']);
  assert.ok(items.slice(0, 4).every((i) => i.level === 'high'));
  for (const k of ['unassigned', 'no_meet_link', 'no_contact', 'agent_waiting']) assert.ok(kinds.includes(k), k);
  assert.equal(items.find((i) => i.kind === 'tenders_closing').count, 1);
  assert.match(items.find((i) => i.kind === 'leads_cold').detail, /Asha/);
  // a one-person team has no "unassigned" problem
  assert.ok(!managerItems({ ...empty, leads: [{ stage: 'qualified', updated_at: ago(1), assigned_to: null }], rolesOn: false }, NOW).some((i) => i.kind === 'unassigned'));
});

test('learning: only automatic searches with 12+ rejects and no accept are paused', () => {
  const rej = (id, n) => Array.from({ length: n }, () => ({ source_id: id, status: 'dismissed' }));
  const sources = [{ id: 'a', name: 'Auto A', auto: true, active: true }, { id: 'b', name: 'Auto B', auto: true, active: true }, { id: 'c', name: 'Mine', auto: false, active: true }, { id: 'd', name: 'Auto D', auto: true, active: true }];
  const v = sourceVerdicts(sources, [...rej('a', 12), ...rej('b', 30), { source_id: 'b', status: 'contacted' }, ...rej('c', 15), ...rej('d', 11)]);
  assert.deepEqual(v.pause.map((p) => p.id), ['a']);       // b has one accepted, d too few
  assert.deepEqual(v.flag.map((p) => p.id), ['c']);        // yours: reported, never paused
});

test('learning: the match threshold is only advised with enough judged results, between 45 and 75', () => {
  const mk = (n, status, score = 60) => Array.from({ length: n }, () => ({ match_score: score, status }));
  assert.equal(scoreAdvice(mk(10, 'dismissed'), 55), null);
  assert.deepEqual(scoreAdvice([...mk(19, 'waste'), ...mk(1, 'contacted')], 55).to, 60);
  assert.deepEqual(scoreAdvice([...mk(5, 'dismissed'), ...mk(15, 'contacted')], 55).to, 50);
  assert.equal(scoreAdvice([...mk(12, 'dismissed'), ...mk(8, 'contacted')], 55), null); // mixed: leave it
  assert.equal(scoreAdvice(mk(30, 'dismissed', 90), 55), null);                          // far above the line: says nothing about it
  assert.equal(scoreAdvice(mk(30, 'dismissed', 77), 75), null);                          // never above 75
  assert.equal(scoreAdvice(mk(30, 'contacted', 47), 45), null);                          // never below 45: news and noise come back
});

test('daily summary: says what happened, and stays honest on a quiet day', () => {
  const stats = { opportunities: 6, best: ['School Dept: VR lab tender'], contacts: 2, emails: 9, leads: 3, hot: 4, booked: 1, won: 0, waiting: 2,
    today: [], tomorrow: [{ when: '10:00 am', who: 'Greenfield School' }] };
  const text = briefText('Example Co', 'Monday, 16 Nov', stats, [{ title: '2 good leads have had no activity for 2+ days' }]);
  for (const part of ['Example Co — Monday, 16 Nov', 'Opportunities found: 6', '+2 contacts found', 'New leads: 3', 'Emails sent: 9', 'Meetings booked: 1', '10:00 am — Greenfield School', "Manager's list", '1. 2 good leads']) assert.ok(text.includes(part), part);
  assert.ok(!text.includes('Deals won'));
  const quiet = briefText('Example Co', 'Sunday', { ...stats, opportunities: 0, best: [], contacts: 0, emails: 0, leads: 0, booked: 0, waiting: 0, tomorrow: [] }, []);
  assert.match(quiet, /A quiet day/);
  assert.match(quiet, /None booked/);
  // a WhatsApp template parameter may not contain line breaks or runs of spaces
  const flat = oneLine(text);
  assert.ok(!/\n|\t| {4}|\*/.test(flat) && flat.length <= 900 && flat.includes('Opportunities found: 6'));
});

test('daily summary: sent once a day, at or after the chosen India time', () => {
  assert.deepEqual(istClock(NOW), { date: '2026-11-16', minutes: 11 * 60 + 30 });
  assert.equal(briefDue(NOW, '18:30', null), false);            // 11:30, too early
  assert.equal(briefDue(NOW, '11:30', null), true);
  assert.equal(briefDue(NOW, '09:00', '2026-11-15'), true);     // yesterday's was sent, today's not
  assert.equal(briefDue(NOW, '09:00', '2026-11-16'), false);    // already sent today
  assert.equal(briefDue(Date.UTC(2026, 10, 16, 19, 0), '00:15', '2026-11-16'), true); // 00:30 on the 17th in India
});

test('WhatsApp numbers: digits with country code; ten digits means India', () => {
  assert.equal(waNumber('+91 98290-12345'), '919829012345');
  assert.equal(waNumber('9829012345'), '919829012345');
  assert.equal(waNumber('0044 7700 900123'), '447700900123');
  assert.equal(waNumber('12345'), null);
});

test('the app, the database and the orchestrator agree on every agent', () => {
  const sql = readFileSync(new URL('../supabase/migrations/027_health_cleardata.sql', import.meta.url), 'utf8');
  // the timings were changed later (035): the newest definition counts
  const minutes = readFileSync(new URL('../supabase/migrations/035_small_runs.sql', import.meta.url), 'utf8');
  const orch = readFileSync(new URL('../supabase/functions/orchestrator/index.ts', import.meta.url), 'utf8');
  assert.equal(AGENTS.length, 9);
  for (const a of AGENTS) {
    assert.match(minutes, new RegExp(`when '${a.kind}'\\s+then ${DEFAULT_MINUTES[a.kind]}\\b`), `${a.kind}: minutes differ from the database`);
    assert.match(sql, new RegExp(`when '${a.task}'\\s+then '${a.kind}'`), `${a.task} → ${a.kind} missing in agent_for_task`);
    assert.match(orch, new RegExp(`\\b${a.task}: "`), `${a.task} has no worker in the orchestrator`);
  }
});

import { funnelOf, funnelItems, funnelLine } from '../supabase/functions/notify/briefing.ts';

test('sales manager funnel: counts each step from real rows', () => {
  const opps = [
    { status: 'new', bot_stage: null, match_score: 70, contact_email: 'a@x.in' },
    { status: 'contacted', bot_stage: 'emailed', match_score: 70, contact_email: 'b@x.in', sent_at: '2026-12-01' },
    { status: 'contacted', bot_stage: 'lead', match_score: 80, contact_email: 'c@x.in', sent_at: '2026-12-01' },
    { status: 'waste', bot_stage: 'not_buyer', match_score: 60, contact_email: 'd@x.in' },
    { status: 'new', bot_stage: 'bad_contact', match_score: 60, contact_email: 'careers@x.in' },
    { status: 'dismissed', bot_stage: null, match_score: 90, contact_email: 'e@x.in' },
  ];
  const f = funnelOf({ opportunities: opps, converted: [], meetings: 1, settings: { autopilot_min_score: 50 } });
  assert.deepEqual(f, { found: 5, withEmail: 5, notBuyer: 1, badContact: 1, emailed: 2, replied: 1, leads: 1, meetings: 1, waiting: 1 });
  assert.match(funnelLine(f), /5 found → 5 with email → 2 emailed/);
});

test('sales manager: converted leads come first, and the blockers that stop leads are raised', () => {
  const opps = Array.from({ length: 3 }, () => ({ status: 'new', bot_stage: null, match_score: 70, contact_email: 'a@x.in' }));
  const off = funnelItems({ opportunities: opps, converted: [{ name: 'Ravi', organization: 'DPS', phone: '98290 00000' }], meetings: 0, settings: {} });
  assert.equal(off[0].kind, 'converted');
  assert.match(off[0].detail, /Ravi \(98290 00000\)/);
  assert.ok(off.some((i) => i.kind === 'autopilot_off'));
  const on = funnelItems({ opportunities: opps, converted: [], meetings: 0, settings: { autopilot_on: true, autopilot_test_email: 'me@x.in', email_via: 'brevo' } });
  assert.deepEqual(on.map((i) => i.kind).sort(), ['no_ai', 'replies_blind', 'test_mode']);
  const good = funnelItems({ opportunities: opps, converted: [], meetings: 0, settings: { autopilot_on: true, email_via: 'gmail', ai_base_url: 'https://x/v1' } });
  assert.deepEqual(good, []);
});
