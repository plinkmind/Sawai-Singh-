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
