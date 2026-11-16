// Automation: where the AI agent looks for buyers, and what it does with them.
//
//   Sources              — automatic searches + the catalogue of direct sources (pages/Sources.jsx)
//   Organisation lists   — optional lists of organisations by city (pages/FindClients.jsx)
//   Agents and activity  — each agent's status, timing and log (pages/Agents.jsx)
//
// The header is the one place to start, pause or stop everything and to run a search now.
import { Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { Play, Pause, Square, Search, Loader2, Rss, MapPinned, Bot } from 'lucide-react';
import { supabase, timeAgo } from '../lib/supabase';
import { useTeam } from '../lib/team';
import { invokeFn } from '../components/AutopilotSettings';

const TABS = [
  { to: '/automation', end: true, label: 'Sources', icon: Rss, admin: true },
  { to: '/automation/lists', label: 'Organisation lists', icon: MapPinned },
  { to: '/automation/agents', label: 'Agents and activity', icon: Bot },
];
const STEPS = [
  ['Find', 'Sources are searched every hour for people asking for what you sell.'],
  ['Match', 'Each result is matched to your offerings and scored.'],
  ['Find the contact', 'The buyer’s official email or phone is looked up.'],
  ['Talk and book', 'The sales agent writes, follows up and books the meeting.'],
];
const kick = () => invokeFn('orchestrator', { action: 'kick' }).catch(() => {});

export default function Automation() {
  const { isAdmin, ready, org, reload } = useTeam();
  const { pathname } = useLocation();
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [last, setLast] = useState(null);
  const [offerings, setOfferings] = useState(null);

  useEffect(() => {
    supabase.from('bot_settings').select('finder_last_run').eq('id', 1).maybeSingle().then(({ data }) => setLast(data?.finder_last_run ?? null));
    supabase.from('offerings').select('id', { count: 'exact', head: true }).eq('active', true).then(({ count }) => setOfferings(count ?? 0));
  }, [busy]);

  const state = org?.agents_state ?? 'stopped';
  const running = state === 'running';
  const act = async (label, fn, done) => {
    setBusy(label); setError(''); setMsg('');
    try { await fn(); if (done) setMsg(done); } catch (e) { setError(e.message); }
    await reload();
    setBusy('');
  };
  const call = async (name, args) => { const { error: e } = await supabase.rpc(name, args); if (e) throw new Error(e.message); };
  const setState = (st) => act(st, async () => { await call('set_agents_state', { p_state: st }); if (st === 'running') await kick(); });
  const searchNow = () => act('now', async () => {
    await call('request_agent_task', { p_kind: 'scan_sources', p_payload: {} });
    await kick();
  }, 'Searching now. New opportunities appear on the Opportunities page in a minute or two.');

  // the Sources tab is for admins; a rep lands on the agents
  if (ready && !isAdmin && pathname.replace(/\/$/, '') === '/automation') return <Navigate to="/automation/agents" replace />;
  const tabs = TABS.filter((t) => isAdmin || !t.admin);

  return (
    <div className="automation">
      <header className="auto-head">
        <div className="auto-title">
          <h1>Automation</h1>
          <p className="muted">Where your AI agent looks for buyers, and what it does with them.</p>
        </div>
        <span className={`run-pill ${running ? '' : 'off'}`}>
          <span className="pulse" /> {running ? 'Running' : state === 'paused' ? 'Paused' : 'Stopped'}
          {running && last?.at ? ` · last search ${timeAgo(last.at)}` : ''}
        </span>
        {isAdmin && (running ? (
          <>
            <button className="btn" disabled={!!busy} onClick={() => setState('paused')}><Pause size={16} /> Pause</button>
            <button className="btn primary" disabled={!!busy} onClick={searchNow}>{busy === 'now' ? <Loader2 size={16} className="spin" /> : <Search size={16} />} Search now</button>
          </>
        ) : offerings === 0 ? (
          <Link className="btn primary" to="/settings">Add what you sell first</Link>
        ) : (
          <>
            {state === 'paused' && <button className="btn ghost" disabled={!!busy} onClick={() => setState('stopped')}><Square size={16} /> Stop</button>}
            <button className="btn primary" disabled={!!busy || offerings === null} onClick={() => setState('running')}>{busy === 'running' ? <Loader2 size={16} className="spin" /> : <Play size={16} />} {state === 'paused' ? 'Resume' : 'Start automation'}</button>
          </>
        ))}
      </header>
      {error && <div className="error">{error}</div>}
      {msg && <div className="onotice">{msg}</div>}

      <ol className="card auto-steps" aria-label="How it works">
        {STEPS.map(([title, text], i) => (
          <li key={title}><span className="step-num">{i + 1}</span><div><b>{title}</b><span className="small muted">{text}</span></div></li>
        ))}
      </ol>

      <nav className="auto-tabs" aria-label="Automation">
        {tabs.map(({ to, end, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => (isActive ? 'on' : '')}><Icon size={15} /> {label}</NavLink>
        ))}
      </nav>
      <div className="auto-body">
        <Suspense fallback={<div className="page muted">Loading…</div>}><Outlet /></Suspense>
      </div>
    </div>
  );
}
