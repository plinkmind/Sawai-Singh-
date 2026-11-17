// The Health Monitor: what it reports, and what it may fix by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { healthCheck, healthScore } from '../supabase/functions/notify/health.ts';

const NOW = Date.UTC(2026, 10, 17, 6, 0, 0);
const ago = (h) => new Date(NOW - h * 3600000).toISOString();
const healthy = (over = {}) => ({
  now: NOW, orgState: 'running', setupDone: true, brevoReady: true, offerings: 3, stuckTasks: 0, lastFinished: ago(0.2),
  settings: { ai_base_url: 'https://api.example.test/v1', ai_model: 'm', alert_emails: 'me@example.test', sender_email: 'sales@example.test', autopilot_on: true, call_hours: '11:00,15:00' },
  agents: [{ kind: 'sales_rep', status: 'active' }], website: { status: 'ready' },
  sources: [{ id: 's1', name: 'Auto · VR', active: true, auto: true }], humanChats: [], chatErrors: { count: 0, last: null },
  calls: [], expiredOpps: 0, duplicateLeads: 0, ...over,
});

test('a healthy app has nothing to report and scores 100', () => {
  assert.deepEqual(healthCheck(healthy()), []);
  assert.equal(healthScore([]), 100);
});

test('reports what it cannot fix, problems first', () => {
  const f = healthCheck(healthy({ lastFinished: ago(5), offerings: 0, settings: { autopilot_on: true }, brevoReady: false,
    calls: [{ status: 'requested', created_at: ago(72), name: 'Ravi' }, { status: 'scheduled', scheduled_at: ago(30) }] }));
  const ids = f.map((x) => x.id);
  for (const id of ['schedule', 'no_offerings', 'email_setup', 'calls_unconfirmed', 'no_ai', 'calls_past', 'no_alert_emails']) assert.ok(ids.includes(id), id);
  assert.equal(f[0].level, 'problem');
  assert.ok(f.every((x) => !x.fix || ['call_hours', 'alert_emails'].includes(x.fix.kind)));
  assert.match(f.find((x) => x.id === 'email_setup').detail, /BREVO_API_KEY/);
  assert.ok(healthScore(f) < 50);
});

test('fixes only what is safe, and only the right rows', () => {
  const f = healthCheck(healthy({
    stuckTasks: 2,
    website: { status: 'analysing', last_crawled_at: ago(2) },
    humanChats: [{ id: 'old', last_message_at: ago(5), agent_replies: 0 }, { id: 'answered', last_message_at: ago(5), agent_replies: 1 }, { id: 'recent', last_message_at: ago(0.5), agent_replies: 0 }],
    sources: [
      { id: 'a1', name: 'Auto · A', active: true, auto: true, last_error: 'x', empty_runs: 9 },
      { id: 'a2', name: 'Auto · B', active: true, auto: true, last_error: 'x', empty_runs: 3 },
      { id: 'm1', name: 'Mine', active: true, auto: false, last_error: 'x', empty_runs: 12 },
    ],
    settings: { ...healthy().settings, call_hours: 'mornings', alert_emails: 'me@example.test, not-an-email' },
  }));
  const fix = Object.fromEntries(f.filter((x) => x.fix).map((x) => [x.fix.kind, x.fix]));
  assert.deepEqual(Object.keys(fix).sort(), ['alert_emails', 'call_hours', 'pause_sources', 'recover_tasks', 'resume_chats', 'website_timeout']);
  assert.deepEqual(fix.resume_chats.ids, ['old']);          // never a chat the team answered, or a fresh one
  assert.deepEqual(fix.pause_sources.ids, ['a1']);          // automatic ones only; yours are reported
  assert.ok(f.some((x) => x.id === 'own_sources_failing' && !x.fix));
  assert.equal(fix.call_hours.value, '11:00,15:00,17:00');
  assert.equal(fix.alert_emails.value, 'me@example.test');
  assert.ok(f.filter((x) => x.fix).every((x) => x.fixed));  // every fix says what it did
  // what it fixed doesn't lower the score
  assert.equal(healthScore(f.filter((x) => x.fix)), 100);
});

// ── where the chatbot loses visitors ──
import { chatFunnel, agentBoard } from '../supabase/functions/notify/health.ts';
const chat = (over = {}) => ({ id: Math.random().toString(36).slice(2), channel: 'website', status: 'bot', last_message_at: ago(3),
  visitor_msgs: 3, has_contact: false, booked: false, step: 'menu', unknown: 0, ai_turns: 0, unanswered: [], ...over });

test('the chatbot funnel counts chats, contacts, calls and where people left', () => {
  const rows = [
    chat({ has_contact: true, booked: true }), chat({ has_contact: true }),
    chat({ step: 'ask_contact' }), chat({ step: 'ask_contact' }), chat({ step: 'ask_time', has_contact: true }),
    chat({ visitor_msgs: 1 }), chat({ step: 'ask_contact', last_message_at: ago(0.1) }),   // still typing: not counted as left
  ];
  const f = chatFunnel(rows, NOW);
  assert.deepEqual([f.chats, f.contact, f.booked, f.leftTotal, f.topLeft, f.oneAndDone], [7, 3, 1, 3, 'ask_contact', 1]);
});

test('reports why the chatbot is not converting', () => {
  const rows = Array.from({ length: 12 }, () => chat({ step: 'ask_contact', unknown: 2, unanswered: ['do you install in Pune?'] }));
  const f = healthCheck(healthy({ chats: rows, aiFailures: { count: 4, last: 'Chatbot AI failed: 401 invalid api key' } }));
  const by = Object.fromEntries(f.map((x) => [x.id, x]));
  assert.equal(by.chat_no_leads.level, 'problem');
  assert.match(by.chat_no_leads.detail, /phone number or email/);
  assert.match(by.chat_booking_dropoff.detail, /FAQs with prices/);
  assert.match(by.chat_not_understood.detail, /do you install in Pune\?/);
  assert.match(by.ai_failing.detail, /401 invalid api key/);
  assert.ok(f.every((x) => !x.fix));                      // advice only; it changes nothing in the chat
  // a handful of chats is too few to judge
  assert.ok(!healthCheck(healthy({ chats: rows.slice(0, 3) })).some((x) => x.id.startsWith('chat_')));
});

// ── how each agent is working ──
test('every agent gets a state: working, behind, failing or waiting', () => {
  const t = (agent, status, h, error = null) => ({ agent, status, created_at: ago(h), finished_at: status === 'queued' ? null : ago(h), error });
  const s = healthy({
    agents: [
      { kind: 'sales_rep', status: 'active' }, { kind: 'web_scout', status: 'active' },
      { kind: 'lead_qualifier', status: 'active' }, { kind: 'opportunity_finder', status: 'active', waiting_for: 'Add what you sell' },
      { kind: 'sales_manager', status: 'active', paused: true },
    ],
    tasks: [t('sales_rep', 'done', 0.1), t('web_scout', 'failed', 1, 'Serper: 403'), t('web_scout', 'failed', 2, 'Serper: 403'), t('web_scout', 'done', 3),
      t('lead_qualifier', 'done', 20)],
  });
  const b = Object.fromEntries(agentBoard(s).map((a) => [a.kind, a]));
  assert.equal(b.sales_rep.state, 'ok');
  assert.equal(b.web_scout.state, 'failing');
  assert.match(b.web_scout.note, /2 of 3 runs failed: Serper: 403/);
  assert.equal(b.lead_qualifier.state, 'late');            // every 3 hours, last ran 20 hours ago
  assert.equal(b.opportunity_finder.state, 'waiting');
  assert.equal(b.sales_manager.state, 'paused');
  const ids = healthCheck(s).map((x) => x.id);
  for (const id of ['agent_failing_web_scout', 'agent_late_lead_qualifier', 'agent_waiting_opportunity_finder']) assert.ok(ids.includes(id), id);
  // when the whole schedule is down, one finding says so instead of one per agent
  assert.ok(!healthCheck({ ...s, lastFinished: ago(5) }).some((x) => x.id.startsWith('agent_late_')));
});

test('notices an agent that works but achieves nothing', () => {
  const runs = Array.from({ length: 7 }, (_, i) => ({ agent: 'opportunity_finder', status: 'done', created_at: ago(i * 5), finished_at: ago(i * 5), error: null }));
  const ids = healthCheck(healthy({ tasks: runs, newOpps3d: 0, waitingMatches: 5 })).map((x) => x.id);
  assert.ok(ids.includes('finder_dry'));
  assert.ok(ids.includes('sales_rep_idle'));
});
