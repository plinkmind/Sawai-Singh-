import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Play, Pause, Square, RefreshCw, Globe, AlertTriangle, Loader2 } from 'lucide-react';
import { supabase, timeAgo, fmtDateTime } from '../lib/supabase';
import { useTeam } from '../lib/team';
import { invokeFn } from '../components/AutopilotSettings';
import { AGENTS, STATUS, DEFAULT_MINUTES, everyText, stateText } from '../lib/agents';
import ManagerAssistant from '../components/ManagerAssistant';
import HealthMonitor from '../components/HealthMonitor';

const rpc = async (name, args) => {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
};
// hands out due tasks straight away instead of waiting for the next 2-minute schedule
const kick = () => invokeFn('orchestrator', { action: 'kick' }).catch(() => {});

const chips = (list) => (list?.length ? <div className="chips">{list.map((x) => <span key={typeof x === 'string' ? x : x.name} className="chip">{typeof x === 'string' ? x : x.name}</span>)}</div> : <span className="muted small">Not found on the website</span>);

export default function Agents() {
  const { isAdmin, org, reload: reloadTeam } = useTeam();
  const [agents, setAgents] = useState([]);
  const [activity, setActivity] = useState([]);
  const [queued, setQueued] = useState([]);
  const [site, setSite] = useState(null);
  const [profile, setProfile] = useState(null);
  const [icp, setIcp] = useState(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    const [a, act, q, w, p, i] = await Promise.all([
      supabase.from('agents').select('*'),
      supabase.from('agent_activity').select('*').order('id', { ascending: false }).limit(40),
      supabase.from('agent_tasks').select('agent, kind, run_after, status').in('status', ['queued', 'running']),
      supabase.from('websites').select('*').maybeSingle(),
      supabase.from('business_profiles').select('*').maybeSingle(),
      supabase.from('ideal_customer_profiles').select('*').maybeSingle(),
    ]);
    if (a.error) { setMissing(true); return; }
    setAgents(a.data ?? []);
    setActivity(act.data ?? []);
    setQueued(q.data ?? []);
    setSite(w.data ?? null);
    setProfile(p.data ?? null);
    setIcp(i.data ?? null);
    setUrl((cur) => cur || w.data?.url || '');
  }, []);

  useEffect(() => {
    load();
    const ch = supabase.channel('agents-page')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'agents' }, load)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'agent_activity' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'websites' }, load)
      .subscribe();
    const t = setInterval(load, 20000);
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, [load]);

  const act = async (label, fn) => {
    setBusy(label);
    setError('');
    try { await fn(); await reloadTeam(); await load(); } catch (e) { setError(e.message); }
    setBusy('');
  };
  const setState = (state) => act(state, async () => { await rpc('set_agents_state', { p_state: state }); if (state === 'running') await kick(); });
  const readSite = () => act('site', async () => { await rpc('request_agent_task', { p_kind: 'analyze_website', p_payload: { url: url.trim() } }); await kick(); });
  const runNow = (a) => act(a.kind, async () => { await rpc('request_agent_task', { p_kind: a.task, p_payload: {} }); await kick(); });
  const pause = (a, paused) => act(a.kind, () => rpc('set_agent_paused', { p_kind: a.kind, p_paused: paused }));

  if (missing) {
    return (
      <div className="page"><div className="card narrow">
        <h2>One step left</h2>
        <p className="muted">The AI Agents page needs the database update. Run <code>022_organizations.sql</code> and <code>023_agents.sql</code> (see UPDATE-BATCH5.md).</p>
      </div></div>
    );
  }

  const state = org?.agents_state ?? 'stopped';
  const byKind = Object.fromEntries(agents.map((a) => [a.kind, a]));
  const reading = site?.status === 'analysing' || byKind.orchestrator?.status === 'working';
  const totals = agents.reduce((t, a) => ({ found: t.found + a.leads_found, done: t.done + a.tasks_completed, failed: t.failed + a.tasks_failed }), { found: 0, done: 0, failed: 0 });

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>AI Agents</h1>
          <p className="muted">Nine agents that find, qualify and contact prospects for you in the background. Everything here is what really happened: no estimates.</p>
        </div>
        {isAdmin && (
          <div className="row">
            <span className={`tag ${state === 'running' ? 'green-tag' : 'muted-tag'}`}>{stateText(state)}{org?.agents_state_at ? ` · ${timeAgo(org.agents_state_at)}` : ''}</span>
            {state !== 'running' && <button className="btn primary" disabled={!!busy} onClick={() => setState('running')}><Play size={16} /> {state === 'paused' ? 'Resume agents' : 'Start AI agents'}</button>}
            {state === 'running' && <button className="btn ghost" disabled={!!busy} onClick={() => setState('paused')}><Pause size={16} /> Pause</button>}
            {state !== 'stopped' && <button className="btn ghost" disabled={!!busy} onClick={() => setState('stopped')}><Square size={16} /> Stop</button>}
          </div>
        )}
      </div>
      {error && <div className="error">{error}</div>}

      <HealthMonitor />
      <ManagerAssistant />

      <div className="card">
        <h2 className="card-title"><Globe size={16} className="inline-icon" /> Your business</h2>
        <p className="muted">Connect your website and the agents read it to learn what you sell, who buys it and where. It is read again every week, and whenever you press the button.</p>
        {isAdmin && (
          <div className="row" style={{ marginBottom: 12 }}>
            <input style={{ flex: 1, minWidth: 220 }} placeholder="https://your-company.com" value={url} onChange={(e) => setUrl(e.target.value)} />
            <button className="btn primary" disabled={!!busy || reading || !url.trim()} onClick={readSite}>
              {reading ? <><Loader2 size={16} className="spin" /> Reading…</> : <><RefreshCw size={16} /> {profile ? 'Read again' : 'Read my website'}</>}
            </button>
          </div>
        )}
        {site?.status === 'error' && <div className="error"><AlertTriangle size={14} className="inline-icon" /> {site.last_error}</div>}
        {site?.last_crawled_at && <p className="small muted">Last read {fmtDateTime(site.last_crawled_at)} · {site.pages_read} pages{profile?.method === 'rules' ? ' · basic reading (connect an AI model in Bot knowledge → Autopilot for a fuller profile)' : profile?.model ? ` · read with ${profile.model}` : ''}</p>}
        {profile && (
          <div className="two-col agent-facts">
            <div>
              <div className="section-title">{profile.company_name || org?.name}</div>
              <p>{profile.description || <span className="muted">No description found on the website.</span>}</p>
              {(profile.industry || profile.business_model) && <p className="small muted">{[profile.industry, profile.business_model].filter(Boolean).join(' · ')}</p>}
              <div className="p-label">Services and products</div>
              {chips([...(profile.services ?? []), ...(profile.products ?? [])])}
              <div className="p-label">Where</div>
              {chips(profile.target_geography)}
              {profile.pricing?.length > 0 && <><div className="p-label">Prices stated on the website</div>{chips(profile.pricing.map((x) => `${x.item}: ${x.price}`))}</>}
            </div>
            <div>
              <div className="section-title">Ideal customer</div>
              <p>{icp?.summary || <span className="muted">Not enough on the website to tell who buys. Add “Who buys it” on your Offerings.</span>}</p>
              <div className="p-label">Kinds of organisation</div>
              {chips(icp?.organisation_types)}
              <div className="p-label">Who decides</div>
              {chips(icp?.decision_makers)}
              <div className="p-label">Signs they need you now</div>
              {chips(icp?.buying_signals)}
            </div>
          </div>
        )}
        {profile && <p className="small muted" style={{ marginTop: 12 }}>The agents search with your <Link className="link" to="/settings/offerings">Offerings</Link> and <Link className="link" to="/automation/lists">Find clients</Link> searches. If the website was your first setup, both were filled in from this profile: check them.</p>}
      </div>

      <div className="stats">
        <div className="card stat"><div className="stat-label">Leads and opportunities found</div><div className="stat-value">{totals.found}</div></div>
        <div className="card stat"><div className="stat-label">Tasks completed</div><div className="stat-value">{totals.done}</div></div>
        <div className="card stat"><div className="stat-label">Tasks failed</div><div className="stat-value">{totals.failed}</div></div>
      </div>

      <div className="grid-cards">
        {AGENTS.map((a) => {
          const row = byKind[a.kind] ?? { status: 'idle', leads_found: 0, tasks_completed: 0 };
          const st = STATUS[row.status] ?? STATUS.idle;
          const next = queued.find((q) => q.agent === a.kind && q.status === 'queued');
          const mins = row.every_minutes ?? DEFAULT_MINUTES[a.kind];
          return (
            <div key={a.kind} className="card" style={{ margin: 0 }}>
              <div className="row">
                <strong>{a.name}</strong>
                <span className="spacer" />
                <span className={st.cls}>{row.status === 'working' && <Loader2 size={11} className="spin inline-icon" />}{st.label}</span>
              </div>
              <p className="small muted">{a.does}</p>
              <ul className="status-list small">
                <li><div><span className="muted">Current task</span><br />{row.current_task || '—'}</div></li>
                <li><div><span className="muted">Current source</span><br /><span className="ellipsis">{row.current_source || '—'}</span></div></li>
                <li><div><span className="muted">Found</span> {row.leads_found} · <span className="muted">Tasks done</span> {row.tasks_completed}{row.tasks_failed ? <> · <span className="danger-text">{row.tasks_failed} failed</span></> : null}</div></li>
                <li><div><span className="muted">Last activity</span> {row.last_activity_at ? timeAgo(row.last_activity_at) : 'never'} · runs {everyText(mins)}{next && state === 'running' && !row.paused ? ` · next ${new Date(next.run_after) <= new Date() ? 'in a moment' : fmtDateTime(next.run_after)}` : ''}</div></li>
              </ul>
              {row.status === 'waiting' && row.waiting_for && <div className="owarn small">{row.waiting_for}</div>}
              {row.last_error && <div className="error small"><AlertTriangle size={13} className="inline-icon" /> {row.last_error}{row.last_error_at ? ` (${timeAgo(row.last_error_at)})` : ''}</div>}
              {isAdmin && (
                <div className="row" style={{ marginTop: 10 }}>
                  <button className="btn ghost small" disabled={!!busy || row.status === 'working' || (state !== 'running' && a.kind !== 'orchestrator')} onClick={() => runNow(a)}>Run now</button>
                  <button className="btn ghost small" disabled={!!busy} onClick={() => pause(a, !row.paused)}>{row.paused ? 'Resume' : 'Pause'}</button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h2 className="card-title">Activity</h2>
        {activity.length === 0 ? <p className="muted">Nothing yet. {state === 'running' ? 'The first results appear within a few minutes.' : 'Press Start AI agents.'}</p> : (
          <ul className="status-list small">
            {activity.map((x) => (
              <li key={x.id}>
                <span className={x.level === 'error' ? 'tag danger-tag' : x.level === 'warn' ? 'tag warn-tag' : 'tag muted-tag'}>{AGENTS.find((a) => a.kind === x.agent)?.name ?? x.agent}</span>
                <div>{x.message}</div>
                <span className="muted" title={fmtDateTime(x.created_at)}>{timeAgo(x.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
