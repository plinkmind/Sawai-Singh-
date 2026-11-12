import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users, CalendarCheck, Trophy, TrendingUp, MessagesSquare, Flame, Rocket, ArrowRight } from 'lucide-react';
import { supabase, STAGES, inr, fmtDateTime, stageLabel } from '../lib/supabase';
import { useTeam } from '../lib/team';

// The signed-in person's own work: their leads, what's due, what's waiting
function MyWork() {
  const { me, rolesOn } = useTeam();
  const [c, setC] = useState(null);
  useEffect(() => {
    if (!me?.email) return;
    const endOfToday = new Date(); endOfToday.setHours(23, 59, 59, 999);
    const mine = me.email.replace(/[\\%_]/g, (ch) => '\\' + ch); // exact match, not a LIKE pattern
    const open = () => supabase.from('leads').select('id', { count: 'exact', head: true }).not('stage', 'in', '("won","lost")');
    Promise.all([
      open().ilike('assigned_to', mine),
      open().ilike('assigned_to', mine).eq('temperature', 'hot'),
      open().ilike('assigned_to', mine).lte('next_step_at', endOfToday.toISOString()),
      open().or('assigned_to.is.null,assigned_to.eq.'),
    ]).then(([a, h, d, u]) => setC({ mine: a.count ?? 0, hot: h.count ?? 0, due: d.count ?? 0, unassigned: u.count ?? 0 }));
  }, [me?.email]);
  if (!rolesOn || !c) return null;
  return (
    <div className="card my-work">
      <h2 className="card-title">Your work{me.name ? `, ${me.name.split(' ')[0]}` : ''}</h2>
      <div className="my-work-grid">
        <Link to="/leads?owner=me"><b>{c.mine}</b><span className="small muted">open leads assigned to you</span></Link>
        <Link to="/leads?owner=me&temp=hot"><b>{c.hot}</b><span className="small muted">of them hot</span></Link>
        <Link to="/leads?owner=me"><b className={c.due ? 'warn-text' : ''}>{c.due}</b><span className="small muted">next steps due today or late</span></Link>
        <Link to="/leads?owner=none"><b>{c.unassigned}</b><span className="small muted">unassigned — pick one up</span></Link>
      </div>
    </div>
  );
}

// shown until Get started is finished
function SetupBanner() {
  const { isAdmin } = useTeam();
  const [show, setShow] = useState(false);
  useEffect(() => {
    supabase.from('bot_settings').select('setup_done').eq('id', 1).maybeSingle()
      .then(({ data }) => setShow(!!data && !data.setup_done));
  }, []);
  if (!show || !isAdmin) return null;
  return (
    <Link to="/setup" className="setup-banner">
      <Rocket size={20} />
      <span><b>Set the app to work in 5 steps.</b> Add your website, what you sell and where, and it starts finding clients with an email or phone by itself.</span>
      <span className="btn sm primary">Get started <ArrowRight size={14} /></span>
    </Link>
  );
}

function Stat({ icon: Icon, label, value, sub }) {
  return (
    <div className="card stat">
      <div className="stat-icon"><Icon size={18} /></div>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="small muted">{sub}</div>}
    </div>
  );
}

function Bars({ rows }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="bars">
      {rows.map((r) => (
        <div key={r.label} className="bar-row">
          <span className="bar-label ellipsis" title={r.label}>{r.label}</span>
          <div className="bar-track"><div className="bar-fill" style={{ width: `${(r.value / max) * 100}%`, background: r.color }} /></div>
          <span className="bar-value">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export default function Dashboard() {
  const [leads, setLeads] = useState(null);
  const [offerings, setOfferings] = useState([]);
  const [convCount, setConvCount] = useState(0);
  const [events, setEvents] = useState([]);

  useEffect(() => {
    (async () => {
      const [l, o, c, e] = await Promise.all([
        supabase.from('leads').select('id, name, organization, stage, score, deal_value, offering_id, created_at, updated_at'),
        supabase.from('offerings').select('id, name'),
        supabase.from('conversations').select('id', { count: 'exact', head: true })
          .gte('created_at', new Date(Date.now() - 30 * 86400000).toISOString()),
        supabase.from('events').select('id, title, start_at, city').eq('active', true)
          .gte('start_at', new Date().toISOString()).order('start_at').limit(4),
      ]);
      setLeads(l.data ?? []);
      setOfferings(o.data ?? []);
      setConvCount(c.count ?? 0);
      setEvents(e.data ?? []);
    })();
  }, []);

  if (!leads) return <div className="page"><p className="muted">Loading…</p></div>;

  const weekAgo = Date.now() - 7 * 86400000;
  const newThisWeek = leads.filter((l) => new Date(l.created_at).getTime() > weekAgo).length;
  const demos = leads.filter((l) => l.stage === 'demo_booked').length;
  const won = leads.filter((l) => l.stage === 'won');
  const wonValue = won.reduce((s, l) => s + Number(l.deal_value || 0), 0);
  const pipelineValue = leads.filter((l) => !['won', 'lost'].includes(l.stage)).reduce((s, l) => s + Number(l.deal_value || 0), 0);
  const closed = leads.filter((l) => ['won', 'lost'].includes(l.stage)).length;
  const winRate = closed ? Math.round((won.length / closed) * 100) : 0;
  const hot = leads.filter((l) => l.score >= 70 && !['won', 'lost'].includes(l.stage))
    .sort((a, b) => b.score - a.score).slice(0, 6);

  const byOffering = offerings.map((o) => ({ label: o.name, value: leads.filter((l) => l.offering_id === o.id).length, color: 'var(--accent)' }));
  const unassigned = leads.filter((l) => !l.offering_id).length;
  if (unassigned) byOffering.push({ label: 'Not identified yet', value: unassigned, color: 'var(--muted-2)' });

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Sales dashboard</h1>
          <p className="muted">How the chatbot and the team are converting website visitors.</p>
        </div>
      </div>
      <SetupBanner />
      <MyWork />

      <div className="stats">
        <Stat icon={MessagesSquare} label="Chats (30 days)" value={convCount} />
        <Stat icon={Users} label="Total leads" value={leads.length} sub={`${newThisWeek} new this week`} />
        <Stat icon={CalendarCheck} label="Demos booked" value={demos} />
        <Stat icon={Trophy} label="Won revenue" value={inr(wonValue)} sub={`${won.length} deals · ${winRate}% win rate`} />
        <Stat icon={TrendingUp} label="Open pipeline" value={inr(pipelineValue)} />
      </div>

      <div className="two-col">
        <div className="card">
          <h2 className="card-title">Pipeline by stage</h2>
          <Bars rows={STAGES.map((s) => ({ label: s.label, value: leads.filter((l) => l.stage === s.key).length, color: s.color }))} />
        </div>
        <div className="card">
          <h2 className="card-title">Leads by offering</h2>
          <Bars rows={byOffering} />
        </div>
      </div>

      <div className="two-col">
        <div className="card">
          <h2 className="card-title"><Flame size={16} className="inline-icon" /> Hot leads to call</h2>
          {hot.length === 0 ? <p className="muted small">No hot leads right now. Leads scoring 70+ appear here.</p> : (
            <ul className="list">
              {hot.map((l) => (
                <li key={l.id}>
                  <div><b>{l.name || 'Unnamed'}</b><div className="small muted">{l.organization || '—'} · {stageLabel(l.stage)}</div></div>
                  <span className="score hot">{l.score}</span>
                </li>
              ))}
            </ul>
          )}
          <Link to="/leads" className="link small">Open pipeline →</Link>
        </div>
        <div className="card">
          <h2 className="card-title">Upcoming events</h2>
          {events.length === 0 ? <p className="muted small">No upcoming events. Add them so the bot can invite visitors.</p> : (
            <ul className="list">
              {events.map((e) => (
                <li key={e.id}>
                  <div><b>{e.title}</b><div className="small muted">{fmtDateTime(e.start_at)}{e.city ? ` · ${e.city}` : ''}</div></div>
                  <span className="tag">in {Math.max(0, Math.ceil((new Date(e.start_at) - Date.now()) / 86400000))}d</span>
                </li>
              ))}
            </ul>
          )}
          <Link to="/events" className="link small">Manage events →</Link>
        </div>
      </div>
    </div>
  );
}
