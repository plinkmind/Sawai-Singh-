// Dashboard: one screen that shows what the AI sales agent is doing and what came of it.
// Every number is read from the database. Nothing here is a sample or an estimate:
// with no data yet, the tiles show 0 and the lists say what will appear.
//
// Also holds the short summaries of the pages that left the menu:
//   Insights → growth chart + pipeline      Email performance → "Email outreach" row
//   AI Agents → Agent status + AI activity
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users, Target, Handshake, CalendarCheck, Play, ArrowRight, ArrowUp, ArrowDown, Search, Mail, CalendarDays, Bot,
  Filter, Sparkles, BarChart3, AlertTriangle, Globe, Loader2, Video, Rocket,
} from 'lucide-react';
import { supabase, timeAgo, stageLabel } from '../lib/supabase';
import { useTeam } from '../lib/team';
import { invokeFn } from '../components/AutopilotSettings';
import { AGENTS } from '../lib/agents';
import { pct } from '../lib/emailStats';

const DAY = 86400000;
const QUALIFIED = ['qualified', 'demo_booked', 'proposal', 'won'];

// change of a count against the 30 days before; null when there is nothing to compare with
const change = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 100) : now > 0 ? null : undefined);
const inWindow = (rows, key, from, to) => rows.filter((r) => { const t = new Date(r[key]).getTime(); return t >= from && t < to; }).length;

function Trend({ value, label = 'vs previous 30 days' }) {
  if (value === undefined) return null; // nothing in either period
  if (value === null) return <span className="trend flat" title="Nothing in the previous 30 days to compare with">new</span>;
  const up = value >= 0;
  return <span className={`trend ${up ? 'up' : 'down'}`} title={label}>{up ? <ArrowUp size={13} /> : <ArrowDown size={13} />} {Math.abs(value)}%</span>;
}

// small line in each tile: the last 30 days, day by day
function Spark({ points, tone }) {
  const max = Math.max(1, ...points);
  const d = points.map((v, i) => `${i ? 'L' : 'M'}${(i / (points.length - 1)) * 70},${22 - (v / max) * 20}`).join(' ');
  return <svg className={`spark ${tone}`} viewBox="0 0 70 24" aria-hidden="true"><path d={d} /></svg>;
}

function Tile({ icon: Icon, tone, value, label, trend, points, to }) {
  return (
    <Link to={to} className="card tile">
      <span className={`tile-icon ${tone}`}><Icon size={24} /></span>
      <div className="tile-main">
        <div className="tile-top"><span className="tile-value">{value}</span><Spark points={points} tone={tone} /></div>
        <div className="tile-foot"><span className="tile-label">{label}</span><Trend value={trend} /></div>
      </div>
    </Link>
  );
}

// ───────────── the friendly robot in the hero (drawn here, no image file) ─────────────
function Robot() {
  return (
    <svg className="hero-bot" viewBox="0 0 300 240" aria-hidden="true">
      <defs>
        <linearGradient id="rb-body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#d9e0ff" /></linearGradient>
        <linearGradient id="rb-face" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#1b1f4b" /><stop offset="1" stopColor="#0b0d2a" /></linearGradient>
        <linearGradient id="rb-glass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#c7d2fe" stopOpacity=".9" /><stop offset="1" stopColor="#93c5fd" stopOpacity=".55" /></linearGradient>
        <radialGradient id="rb-eye"><stop offset="0" stopColor="#7dd3fc" /><stop offset="1" stopColor="#2563eb" /></radialGradient>
      </defs>
      {/* chart panel it is showing */}
      <g transform="rotate(8 230 130)">
        <rect x="170" y="78" width="118" height="98" rx="14" fill="url(#rb-glass)" stroke="#fff" strokeWidth="2" />
        <rect x="186" y="140" width="12" height="22" rx="3" fill="#fff" opacity=".9" />
        <rect x="205" y="128" width="12" height="34" rx="3" fill="#fff" opacity=".9" />
        <rect x="224" y="116" width="12" height="46" rx="3" fill="#fff" opacity=".9" />
        <rect x="243" y="104" width="12" height="58" rx="3" fill="#fff" opacity=".9" />
        <path d="M184 128 L214 108 L232 116 L268 90" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M256 88 L270 88 L268 102" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      {/* body */}
      <ellipse cx="120" cy="232" rx="78" ry="8" fill="#6d3df5" opacity=".14" />
      <path d="M70 240 C66 190 84 162 120 162 C156 162 174 190 170 240 Z" fill="url(#rb-body)" />
      <circle cx="120" cy="204" r="13" fill="#bfdbfe" /><circle cx="120" cy="204" r="6" fill="#60a5fa" />
      {/* pointing arm */}
      <path d="M76 196 C52 190 40 176 34 164" fill="none" stroke="#e5eaff" strokeWidth="20" strokeLinecap="round" />
      <path d="M34 164 L18 150" fill="none" stroke="#fff" strokeWidth="11" strokeLinecap="round" />
      {/* head with headset */}
      <path d="M52 100 a68 62 0 0 1 136 0" fill="none" stroke="#c7d2fe" strokeWidth="8" />
      <rect x="40" y="88" width="20" height="38" rx="10" fill="#a5b4fc" /><rect x="180" y="88" width="20" height="38" rx="10" fill="#a5b4fc" />
      <rect x="54" y="48" width="132" height="112" rx="50" fill="url(#rb-body)" />
      <rect x="68" y="72" width="104" height="66" rx="30" fill="url(#rb-face)" />
      <circle cx="98" cy="102" r="12" fill="url(#rb-eye)" /><circle cx="142" cy="102" r="12" fill="url(#rb-eye)" />
      <circle cx="94" cy="98" r="3.5" fill="#fff" /><circle cx="138" cy="98" r="3.5" fill="#fff" />
      <path d="M110 122 q10 7 20 0" fill="none" stroke="#7dd3fc" strokeWidth="3" strokeLinecap="round" />
      {/* sparkles */}
      <path d="M22 60 l4 10 10 4 -10 4 -4 10 -4 -10 -10 -4 10 -4z" fill="#8b5cf6" opacity=".8" />
      <path d="M262 36 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3z" fill="#a78bfa" opacity=".8" />
    </svg>
  );
}

// ───────────── growth chart: leads and opportunities found, running total over 30 days ─────────────
const SERIES = [
  { key: 'leads', label: 'Leads', color: 'var(--series-1)' },
  { key: 'opps', label: 'Opportunities', color: 'var(--series-2)' },
];
const dayLabel = (t) => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

function GrowthChart({ days }) {
  const [hover, setHover] = useState(null);
  const box = useRef(null);
  const W = 580; const H = 210; const L = 34; const R = 124; const T = 14; const B = 26;
  const max = Math.max(4, ...days.map((d) => Math.max(d.leads, d.opps)));
  const top = Math.ceil(max / 4) * 4;
  const x = (i) => L + (i / (days.length - 1)) * (W - L - R);
  const y = (v) => T + (1 - v / top) * (H - T - B);
  const path = (k) => days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join(' ');
  const lastI = days.length - 1;
  // end labels must not sit on top of each other
  let ya = y(days[lastI].leads); let yb = y(days[lastI].opps);
  if (Math.abs(ya - yb) < 14) { const mid = (ya + yb) / 2; if (ya <= yb) { ya = mid - 7; yb = mid + 7; } else { ya = mid + 7; yb = mid - 7; } }
  const endY = { leads: ya, opps: yb };

  const onMove = (e) => {
    const r = box.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(lastI, Math.round(((px - L) / (W - L - R)) * lastI))));
  };
  const h = hover === null ? null : days[hover];
  const total = days[lastI].leads + days[lastI].opps;

  return (
    <div className="growth">
      <div className="chart-legend2">
        {SERIES.map((s) => <span key={s.key}><i style={{ background: s.color }} /> {s.label}</span>)}
        <span className="muted">running total, last 30 days</span>
      </div>
      <div className="growth-plot" ref={box} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Leads and opportunities found over the last 30 days. ${days[lastI].leads} leads and ${days[lastI].opps} opportunities in total.`}>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <g key={f}>
              <line x1={L} x2={W - R} y1={y(top * f)} y2={y(top * f)} className="grid-line" />
              <text x={L - 8} y={y(top * f) + 4} textAnchor="end" className="axis-text">{Math.round(top * f)}</text>
            </g>
          ))}
          {[0, 7, 14, 21, lastI].map((i) => <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === lastI ? 'end' : 'middle'} className="axis-text">{dayLabel(days[i].t)}</text>)}
          {total === 0 && <text x={(L + W - R) / 2} y={H / 2} textAnchor="middle" className="axis-text">Nothing found in the last 30 days yet</text>}
          {SERIES.map((s) => <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />)}
          {SERIES.map((s) => (
            <g key={s.key}>
              <circle cx={x(lastI)} cy={y(days[lastI][s.key])} r="4" fill={s.color} stroke="#fff" strokeWidth="2" />
              <text x={x(lastI) + 10} y={endY[s.key] + 4} className="end-label">{days[lastI][s.key]} {s.label.toLowerCase()}</text>
            </g>
          ))}
          {h && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className="cross" />
              {SERIES.map((s) => <circle key={s.key} cx={x(hover)} cy={y(h[s.key])} r="4.5" fill={s.color} stroke="#fff" strokeWidth="2" />)}
            </g>
          )}
        </svg>
        {h && (
          <div className="chart-tip" style={{ left: `${(x(hover) / W) * 100}%` }} data-side={hover > lastI * 0.6 ? 'left' : 'right'}>
            <b>{dayLabel(h.t)}</b>
            {SERIES.map((s) => <span key={s.key}><i style={{ background: s.color }} /> {s.label} <b>{h[s.key]}</b> <em>+{h[`${s.key}New`]} that day</em></span>)}
          </div>
        )}
      </div>
    </div>
  );
}

function Ring({ value }) {
  const r = 52; const c = 2 * Math.PI * r;
  return (
    <svg className="ring" viewBox="0 0 130 130" role="img" aria-label={`${value}% of leads are qualified`}>
      <defs><linearGradient id="ring-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#7c3aed" /><stop offset="1" stopColor="#38bdf8" /></linearGradient></defs>
      <circle cx="65" cy="65" r={r} className="ring-track" />
      <circle cx="65" cy="65" r={r} className="ring-bar" stroke="url(#ring-g)" strokeDasharray={`${(value / 100) * c} ${c}`} transform="rotate(-90 65 65)" />
      <text x="65" y="74" textAnchor="middle" className="ring-text">{value}%</text>
    </svg>
  );
}

// ───────────── pipeline funnel ─────────────
const FUNNEL = [
  { key: 'all', label: 'Total leads', color: '#2f8fe8' },
  { key: 'qualified', label: 'Qualified', color: '#7c4df0' },
  { key: 'demo_booked', label: 'Demo booked', color: '#12a37f' },
  { key: 'proposal', label: 'Proposal', color: '#e8830c' },
  { key: 'won', label: 'Closed won', color: '#d6409f' },
];
function Funnel({ counts }) {
  const W = 150; const rowH = 30; const gap = 4;
  return (
    <div className="funnel2">
      <svg viewBox={`0 0 ${W} ${FUNNEL.length * (rowH + gap)}`} aria-hidden="true">
        {FUNNEL.map((f, i) => {
          const w1 = W * (1 - i * 0.17); const w2 = W * (1 - (i + 1) * 0.17); const yy = i * (rowH + gap);
          return <path key={f.key} d={`M${(W - w1) / 2},${yy} H${(W + w1) / 2} L${(W + w2) / 2},${yy + rowH} H${(W - w2) / 2} Z`} fill={f.color} />;
        })}
      </svg>
      <ul>
        {FUNNEL.map((f) => <li key={f.key}><i style={{ background: f.color }} /> <span>{f.label}</span> <b>{counts[f.key]}</b></li>)}
      </ul>
    </div>
  );
}

const ACT_ICON = { opportunity_finder: Search, web_scout: Globe, sales_rep: Mail, meeting_scheduler: CalendarDays, lead_qualifier: Target, orchestrator: Bot };
const oppTag = (o) => (o.status === 'contacted' ? { t: 'Contacted', c: 'green-tag' } : o.match_score >= 80 ? { t: 'Hot', c: 'hot-tag' } : o.ai_fit === 'yes' ? { t: 'Qualified', c: 'green-tag' } : { t: 'New', c: 'blue-tag' });

export default function Dashboard() {
  const { isAdmin, org, me, rolesOn, reload: reloadTeam } = useTeam();
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const since60 = new Date(Date.now() - 60 * DAY).toISOString();
    const since30 = new Date(Date.now() - 30 * DAY).toISOString();
    const now = new Date().toISOString();
    const [leads, opps, oppsNew, recent, upcoming, calls, activity, agents, settings, offerings, email] = await Promise.all([
      supabase.from('leads').select('id, stage, score, assigned_to, temperature, next_step_at, created_at').limit(5000),
      supabase.from('opportunities').select('id, created_at, status').neq('status', 'deleted').gte('created_at', since60).limit(5000),
      supabase.from('opportunities').select('id', { count: 'exact', head: true }).eq('status', 'new').neq('kind', 'prospect'),
      supabase.from('opportunities').select('*').in('status', ['new', 'contacted']).order('created_at', { ascending: false }).limit(4),
      supabase.from('calls').select('id, name, organization, topic, scheduled_at, meet_url').eq('status', 'scheduled').gte('scheduled_at', now).order('scheduled_at').limit(4),
      supabase.from('calls').select('id, created_at, status').neq('status', 'cancelled').gte('created_at', since60).limit(2000),
      supabase.from('agent_activity').select('id, agent, level, message, created_at').order('id', { ascending: false }).limit(5),
      supabase.from('agents').select('kind, status, current_task, current_source, last_activity_at, last_error, waiting_for'),
      supabase.from('bot_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('offerings').select('id', { count: 'exact', head: true }).eq('active', true),
      supabase.rpc('email_performance', { since: since30 }),
    ]);
    // an install without the team columns (020) still gets its numbers
    let leadRows = leads.data;
    if (leads.error) {
      const basic = await supabase.from('leads').select('id, stage, score, created_at').limit(5000);
      if (basic.error) setError(basic.error.message);
      leadRows = basic.data;
    }
    setD({
      leads: leadRows ?? [], opps: opps.data ?? [], oppsNew: oppsNew.count ?? 0, recent: recent.data ?? [], upcoming: upcoming.data ?? [],
      calls: calls.data ?? [], activity: activity.data ?? [], agents: agents.data ?? [], settings: settings.data ?? {},
      offerings: offerings.count ?? 0, email: email.error ? null : email.data?.totals ?? null,
    });
  }, []);

  useEffect(() => {
    load();
    let t;
    const soon = () => { clearTimeout(t); t = setTimeout(load, 1500); };
    const ch = supabase.channel('dashboard')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'agent_activity' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'agents' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'calls' }, soon)
      .subscribe();
    const every = setInterval(load, 60000);
    return () => { clearTimeout(t); clearInterval(every); supabase.removeChannel(ch); };
  }, [load]);

  const m = useMemo(() => {
    if (!d) return null;
    const now = Date.now(); const a = now - 30 * DAY; const b = now - 60 * DAY;
    const qualified = d.leads.filter((l) => QUALIFIED.includes(l.stage));
    // running totals per day, for the chart and the sparklines
    const start = new Date(a); start.setHours(0, 0, 0, 0);
    const days = Array.from({ length: 31 }, (_, i) => ({ t: start.getTime() + i * DAY, leadsNew: 0, oppsNew: 0, callsNew: 0, qualNew: 0 }));
    const slot = (iso) => Math.floor((new Date(iso).getTime() - start.getTime()) / DAY);
    for (const l of d.leads) { const i = slot(l.created_at); if (days[i]) { days[i].leadsNew++; if (QUALIFIED.includes(l.stage)) days[i].qualNew++; } }
    for (const o of d.opps) { const i = slot(o.created_at); if (days[i]) days[i].oppsNew++; }
    for (const c of d.calls) { const i = slot(c.created_at); if (days[i]) days[i].callsNew++; }
    let tl = 0; let to = 0;
    for (const day of days) { tl += day.leadsNew; to += day.oppsNew; day.leads = tl; day.opps = to; }
    const stage = (k) => d.leads.filter((l) => l.stage === k).length;
    return {
      days,
      totalLeads: d.leads.length,
      qualified: qualified.length,
      rate: pct(qualified.length, d.leads.length),
      meetings: inWindow(d.calls, 'created_at', a, now + DAY),
      trend: {
        leads: change(inWindow(d.leads, 'created_at', a, now + DAY), inWindow(d.leads, 'created_at', b, a)),
        qualified: change(inWindow(qualified, 'created_at', a, now + DAY), inWindow(qualified, 'created_at', b, a)),
        opps: change(inWindow(d.opps, 'created_at', a, now + DAY), inWindow(d.opps, 'created_at', b, a)),
        meetings: change(inWindow(d.calls, 'created_at', a, now + DAY), inWindow(d.calls, 'created_at', b, a)),
      },
      funnel: { all: d.leads.length, qualified: qualified.length, demo_booked: stage('demo_booked') + stage('proposal') + stage('won'), proposal: stage('proposal') + stage('won'), won: stage('won') },
    };
  }, [d]);

  if (!d || !m) return <div className="page wide"><p className="muted">Loading…</p></div>;

  const state = org?.agents_state ?? 'stopped';
  const running = state === 'running';
  const working = d.agents.find((a) => a.status === 'working');
  const lastActive = d.agents.map((a) => a.last_activity_at).filter(Boolean).sort().pop();
  const problem = d.agents.find((a) => a.last_error);
  const needsSetup = d.offerings === 0;
  const mine = rolesOn && me?.email ? d.leads.filter((l) => String(l.assigned_to ?? '').toLowerCase() === me.email.toLowerCase() && !['won', 'lost'].includes(l.stage)) : null;

  const start = async () => {
    setBusy(true); setError('');
    const { error: e } = await supabase.rpc('set_agents_state', { p_state: 'running' });
    if (e) setError(e.message); else await invokeFn('orchestrator', { action: 'kick' }).catch(() => {});
    await reloadTeam(); await load();
    setBusy(false);
  };

  return (
    <div className="page wide dash">
      {error && <div className="error">{error}</div>}

      <div className="dash-top">
        <section className="hero">
          <div className="hero-text">
            <h1>{running ? <>Your AI Sales Agent is<br />Working <span>24/7</span></> : needsSetup ? <>Set up your<br />AI Sales Agent</> : <>Your AI Sales Agent is<br /><span>{state === 'paused' ? 'Paused' : 'Ready to start'}</span></>}</h1>
            <p>{needsSetup
              ? 'Connect your website and tell the AI what you sell. It then finds people asking for it, qualifies them and manages the sales conversations.'
              : 'Discover new clients, engage prospects and grow your business — automatically!'}</p>
            {needsSetup && isAdmin
              ? <Link to="/settings" className="btn primary hero-btn"><Rocket size={17} /> Set up in 2 steps <ArrowRight size={16} /></Link>
              : isAdmin
                ? <Link to="/automation/agents" className="btn primary hero-btn"><Play size={16} fill="currentColor" /> View Live Activity <ArrowRight size={16} /></Link>
                : <Link to="/opportunities" className="btn primary hero-btn"><Play size={16} fill="currentColor" /> View Opportunities <ArrowRight size={16} /></Link>}
          </div>
          <Robot />
        </section>

        <section className={`agent-status ${running ? 'on' : ''}`} aria-label="Agent status">
          <div className="as-label"><span className="as-dot" /> Agent Status</div>
          <div className="as-state">{running ? 'Active' : state === 'paused' ? 'Paused' : 'Stopped'}
            <svg viewBox="0 0 60 30" aria-hidden="true"><path d="M2 16 H16 L21 6 L28 26 L34 10 L38 16 H58" /></svg>
          </div>
          <div className="as-task">{running
            ? (working ? `${working.current_task || 'Working'}…` : 'Waiting for the next scheduled run')
            : needsSetup ? 'Finish the setup to start' : 'Not searching right now'}</div>
          {working?.current_source && <div className="as-source ellipsis" title={working.current_source}>{working.current_source}</div>}
          <div className="as-foot">
            {running
              ? <span className="as-pill">Last active: {lastActive ? timeAgo(lastActive) : 'not yet'}</span>
              : isAdmin && !needsSetup && <button className="as-start" onClick={start} disabled={busy}>{busy ? <Loader2 size={15} className="spin" /> : <Play size={15} fill="currentColor" />} {state === 'paused' ? 'Resume' : 'Start automation'}</button>}
          </div>
          {problem && isAdmin && <Link to="/automation/agents" className="as-warn"><AlertTriangle size={13} /> {AGENTS.find((a) => a.kind === problem.kind)?.name}: needs attention</Link>}
        </section>
      </div>

      <div className="tiles">
        <Tile icon={Users} tone="violet" value={m.totalLeads} label="Total Leads" trend={m.trend.leads} points={m.days.map((x) => x.leads)} to="/leads" />
        <Tile icon={Target} tone="blue" value={m.qualified} label="Qualified Prospects" trend={m.trend.qualified} points={m.days.map((x) => x.qualNew)} to="/leads" />
        <Tile icon={Handshake} tone="green" value={d.oppsNew} label="Opportunities" trend={m.trend.opps} points={m.days.map((x) => x.opps)} to="/opportunities" />
        <Tile icon={CalendarCheck} tone="orange" value={m.meetings} label="Meetings Booked" trend={m.trend.meetings} points={m.days.map((x) => x.callsNew)} to="/meetings" />
      </div>

      {mine && (mine.length > 0 || !isAdmin) && (
        <div className="card my-work">
          <div className="my-work-grid">
            <Link to="/leads?owner=me"><b>{mine.length}</b><span className="small muted">open leads assigned to you</span></Link>
            <Link to="/leads?owner=me&temp=hot"><b>{mine.filter((l) => l.temperature === 'hot').length}</b><span className="small muted">of them hot</span></Link>
            <Link to="/leads?owner=me"><b>{mine.filter((l) => l.next_step_at && new Date(l.next_step_at).getTime() < Date.now() + DAY).length}</b><span className="small muted">next steps due today or late</span></Link>
            <Link to="/leads?owner=none"><b>{d.leads.filter((l) => !l.assigned_to && !['won', 'lost'].includes(l.stage)).length}</b><span className="small muted">unassigned — pick one up</span></Link>
          </div>
        </div>
      )}

      <div className="dash-mid">
        <section className="card">
          <div className="card-head">
            <h2><BarChart3 size={19} /> Sales Growth Overview</h2>
            <Link to="/settings/insights" className="link small">Full insights <ArrowRight size={13} /></Link>
          </div>
          <div className="growth-wrap">
            <div className="ring-box">
              <Ring value={m.rate} />
              <b>Qualified rate</b>
              <span className="small muted">{m.qualified} of {m.totalLeads} leads</span>
            </div>
            <GrowthChart days={m.days} />
          </div>
          {d.email && (
            <Link to="/settings/email-performance" className="email-row" title="Open Email performance">
              <span><Mail size={15} /> <b>Email outreach</b> · 30 days</span>
              <span><b>{d.email.sent ?? 0}</b> sent</span>
              <span><b>{pct(d.email.opened, d.email.sent)}%</b> opened</span>
              <span><b>{d.email.replied ?? 0}</b> replied</span>
              <span><b>{d.email.booked ?? 0}</b> booked a call</span>
            </Link>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h2><Sparkles size={19} /> AI Activity</h2>
            <span className={`live ${running ? 'on' : ''}`}><i /> {running ? 'Live' : state === 'paused' ? 'Paused' : 'Off'}</span>
          </div>
          {d.activity.length === 0
            ? <p className="muted small">Nothing yet. {running ? 'The first results appear within a few minutes.' : 'What the agents find, send and book shows up here once automation is started.'}</p>
            : (
              <ul className="activity">
                {d.activity.map((x) => {
                  const Icon = x.level === 'error' ? AlertTriangle : ACT_ICON[x.agent] ?? Bot;
                  return (
                    <li key={x.id} className={x.level}>
                      <span className={`act-icon ${x.agent}`}><Icon size={15} /></span>
                      <div><b className="clamp2">{x.message}</b><span className="small muted">{AGENTS.find((a) => a.kind === x.agent)?.name ?? x.agent}</span></div>
                      <time className="small muted">{timeAgo(x.created_at)}</time>
                    </li>
                  );
                })}
              </ul>
            )}
          {isAdmin && <Link to="/automation/agents" className="link small">All agents and activity <ArrowRight size={13} /></Link>}
        </section>
      </div>

      <div className="dash-bottom">
        <section className="card">
          <div className="card-head"><h2><Filter size={18} /> Sales Pipeline</h2><Link to="/leads" className="link small">View Details <ArrowRight size={13} /></Link></div>
          <Funnel counts={m.funnel} />
        </section>

        <section className="card">
          <div className="card-head"><h2><Target size={18} /> Recent Opportunities</h2><Link to="/opportunities" className="link small">View All <ArrowRight size={13} /></Link></div>
          {d.recent.length === 0
            ? <p className="muted small">No opportunities yet. Tenders, requests for quotation and people asking for what you sell appear here as they are found.</p>
            : (
              <ul className="rows">
                {d.recent.map((o) => {
                  const tag = oppTag(o);
                  return (
                    <li key={o.id}>
                      <span className="row-icon"><Target size={17} /></span>
                      <div className="row-main">
                        <b className="ellipsis" title={o.title}>{o.org_name || o.title}</b>
                        <span className="small muted ellipsis">{[o.org_name ? o.title : o.source_name, o.budget].filter(Boolean).join(' · ')}</span>
                      </div>
                      <span className={`tag ${tag.c}`}>{tag.t}</span>
                      <time className="small muted">{timeAgo(o.created_at)}</time>
                    </li>
                  );
                })}
              </ul>
            )}
        </section>

        <section className="card">
          <div className="card-head"><h2><CalendarDays size={18} /> Upcoming Meetings</h2><Link to="/meetings" className="link small">View All <ArrowRight size={13} /></Link></div>
          {d.upcoming.length === 0
            ? <p className="muted small">No meetings booked yet. When a prospect picks a time, it shows up here and your team gets a reminder.</p>
            : (
              <ul className="rows">
                {d.upcoming.map((c) => {
                  const at = new Date(c.scheduled_at);
                  const today = at.toDateString() === new Date().toDateString();
                  return (
                    <li key={c.id}>
                      <span className="when"><b>{at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }).replace(/\s?(am|pm)/i, '')}</b>{at.getHours() < 12 ? 'AM' : 'PM'}</span>
                      <div className="row-main">
                        <b className="ellipsis">{c.organization || c.name || 'Prospect'}</b>
                        <span className="small muted ellipsis">{[today ? 'Today' : at.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }), c.topic || (c.organization ? c.name : null)].filter(Boolean).join(' · ')}</span>
                      </div>
                      {c.meet_url
                        ? <a className="btn sm primary pill" href={c.meet_url} target="_blank" rel="noreferrer"><Video size={13} /> Join</a>
                        : <Link className="btn sm pill" to="/meetings">Open</Link>}
                    </li>
                  );
                })}
              </ul>
            )}
        </section>
      </div>
      <p className="small muted dash-note">Lead stages: {['new', ...QUALIFIED].map(stageLabel).join(' → ')}. “Qualified” counts every lead at Qualified or beyond.</p>
    </div>
  );
}
