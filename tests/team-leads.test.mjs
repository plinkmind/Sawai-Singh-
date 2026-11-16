import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { filterLeads, matchesOwner, stagePatch } from '../src/lib/leadFilters.js';
import { initials, avatarColor } from '../src/lib/people.js';

const leads = [
  { id: 1, name: 'Ravi', assigned_to: 'Ravi@PlinkMind.world', stage: 'new', temperature: 'hot', offering_id: 'vr' },
  { id: 2, name: 'Asha', assigned_to: null, stage: 'qualified', temperature: 'warm', offering_id: 'ar' },
  { id: 3, name: 'Meena', assigned_to: '  ', stage: 'won', organization: 'DPS Jaipur' },
  { id: 4, name: 'Kabir', assigned_to: 'asha@plinkmind.world', stage: 'new' },
];

test('owner filter: everyone, me (case-insensitive), unassigned, a person', () => {
  assert.equal(filterLeads(leads, {}).length, 4);
  assert.deepEqual(filterLeads(leads, { owner: 'me', me: 'ravi@plinkmind.world' }).map((l) => l.id), [1]);
  assert.deepEqual(filterLeads(leads, { owner: 'none' }).map((l) => l.id), [2, 3]);
  assert.deepEqual(filterLeads(leads, { owner: 'asha@plinkmind.world' }).map((l) => l.id), [4]);
  assert.equal(matchesOwner(leads[0], 'me', ''), false, 'no signed-in email → nothing is "mine"');
});

test('filters combine with search, offering and temperature', () => {
  assert.deepEqual(filterLeads(leads, { q: 'dps' }).map((l) => l.id), [3]);
  assert.deepEqual(filterLeads(leads, { q: 'asha@' }).map((l) => l.id), [4], 'search finds the assignee too');
  assert.deepEqual(filterLeads(leads, { offering: 'vr', temp: 'hot' }).map((l) => l.id), [1]);
  assert.deepEqual(filterLeads(leads, { owner: 'none', temp: 'warm' }).map((l) => l.id), [2]);
});

test('stagePatch keeps a reason only for won/lost', () => {
  assert.deepEqual(stagePatch('won', ' Best price '), { stage: 'won', close_reason: 'Best price' });
  assert.deepEqual(stagePatch('lost', '   '), { stage: 'lost' });
  assert.deepEqual(stagePatch('qualified', 'ignored'), { stage: 'qualified' });
  assert.equal(stagePatch('lost', 'x'.repeat(900)).close_reason.length, 500);
});

test('avatars: initials and a stable colour', () => {
  assert.equal(initials('Ravi Kumar'), 'RK');
  assert.equal(initials('ravi.kumar@plinkmind.world'), 'RK');
  assert.equal(initials('asha@x.in'), 'AS');
  assert.equal(initials(''), '');
  assert.equal(avatarColor('a@b.in'), avatarColor('a@b.in'));
  assert.match(avatarColor('a@b.in'), /^hsl\(\d+ 55% 45%\)$/);
});

// ───── guards: things that silently break when someone edits one file but not the other ─────
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('every admin-only settings page is also protected by its route', () => {
  // the admin-only pages now live in Settings (the six-item sidebar has none)
  const settings = read('../src/pages/Settings.jsx');
  const app = read('../src/App.jsx');
  const adminPaths = [...settings.matchAll(/\{ to: '\/settings\/?([\w-]*)'[^}]*admin: true/g)].map((m) => m[1]);
  assert.ok(adminPaths.length >= 5, `found ${adminPaths.length} admin pages`);
  for (const path of adminPaths) {
    const route = path ? `path="${path}" element=\\{<AdminOnly>` : 'index element=\\{<AdminOnly>';
    assert.match(app, new RegExp(route), `/settings/${path} is admin-only in Settings but not in App.jsx`);
  }
});

test('every database function the app calls exists in a migration', () => {
  const sql = readdirSync(new URL('../supabase/migrations/', import.meta.url)).map((f) => read(`../supabase/migrations/${f}`)).join('\n');
  const srcFiles = (dir) => readdirSync(new URL(dir, import.meta.url), { recursive: true }).filter((f) => /\.(jsx?|ts)$/.test(f)).map((f) => read(`${dir}${f}`));
  const code = [...srcFiles('../src/'), ...srcFiles('../supabase/functions/')].join('\n');
  const called = new Set([...code.matchAll(/\.rpc\(\s*['"](\w+)['"]/g)].map((m) => m[1]));
  assert.ok(called.has('email_performance') && called.has('team_load') && called.has('rate_hit'));
  for (const fn of called) assert.match(sql, new RegExp(`create or replace function (public\\.)?${fn}\\s*\\(`, 'i'), `rpc('${fn}') has no migration`);
});
