import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Home, Target, Users, Sparkles, CalendarDays, Zap, Settings as SettingsIcon, LogOut, Menu, X, Search, Bell, ChevronDown, Building2, KeyRound,
} from 'lucide-react';
import Modal from './Modal';
import FeedbackButton from './Feedback';
import { supabase, timeAgo } from '../lib/supabase';
import Logo from '../components/Logo';
import AlertToasts, { useAlerts } from './AlertToasts';
import { useTeam, initials, avatarColor } from '../lib/team';

// The whole menu. Sources and agents are in Automation; everything else is inside Settings.
const NAV = [
  { to: '/', label: 'Dashboard', icon: Home, end: true },
  { to: '/opportunities', label: 'Opportunities', icon: Target, badge: 'opps' },
  { to: '/leads', label: 'Leads', icon: Users, badge: 'leads' },
  { to: '/conversations', label: 'AI Conversations', icon: Sparkles, badge: 'chats' },
  { to: '/meetings', label: 'Meetings', icon: CalendarDays, badge: 'meetings' },
  { to: '/automation', label: 'Automation', icon: Zap, admin: true }, // team members don't see it
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
];

// closes a dropdown when you click anywhere else or press Escape
function useDismiss(open, close) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}

// ───────────── Search leads, companies and opportunities ─────────────
function GlobalSearch() {
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const [open, setOpen] = useState(false);
  const input = useRef(null);
  const navigate = useNavigate();
  const box = useDismiss(open, () => setOpen(false));

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); input.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    // characters that would change the meaning of the database filter are left out
    const term = q.trim().replace(/[%,()*\\]/g, ' ').trim();
    if (term.length < 2) { setRes(null); return undefined; }
    const t = setTimeout(async () => {
      const like = `%${term}%`;
      const [l, o] = await Promise.all([
        supabase.from('leads').select('id, name, organization, stage').or(`name.ilike.${like},organization.ilike.${like},email.ilike.${like}`).order('updated_at', { ascending: false }).limit(5),
        supabase.from('opportunities').select('id, title, org_name, match_score').neq('status', 'deleted').or(`title.ilike.${like},org_name.ilike.${like}`).order('match_score', { ascending: false }).limit(5),
      ]);
      setRes({ term, leads: l.data ?? [], opps: o.data ?? [] });
      setOpen(true);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const go = (to) => { setOpen(false); setQ(''); navigate(to); };
  const empty = res && !res.leads.length && !res.opps.length;

  return (
    <div className="gsearch" ref={box}>
      <Search size={17} />
      <input ref={input} value={q} placeholder="Search leads, companies, or opportunities…" aria-label="Search"
        onChange={(e) => setQ(e.target.value)} onFocus={() => res && setOpen(true)}
        onKeyDown={(e) => { if (e.key === 'Enter' && q.trim()) go(`/leads?q=${encodeURIComponent(q.trim())}`); }} />
      <kbd>⌘ K</kbd>
      {open && res && (
        <div className="gsearch-pop">
          {empty && <div className="pop-empty">Nothing found for “{res.term}”.</div>}
          {res.leads.length > 0 && <div className="pop-label">Leads</div>}
          {res.leads.map((l) => (
            <button key={l.id} onClick={() => go(`/leads?q=${encodeURIComponent(l.name || l.organization || res.term)}`)}>
              <Users size={15} /> <span className="ellipsis"><b>{l.name || 'Unnamed'}</b>{l.organization ? ` · ${l.organization}` : ''}</span>
            </button>
          ))}
          {res.opps.length > 0 && <div className="pop-label">Opportunities</div>}
          {res.opps.map((o) => (
            <button key={o.id} onClick={() => go(`/opportunities?q=${encodeURIComponent(res.term)}`)}>
              <Target size={15} /> <span className="ellipsis"><b>{o.org_name || o.title}</b>{o.org_name ? ` · ${o.title}` : ''}</span>
              <span className="muted small">{o.match_score}%</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────── Alerts (the bell) ─────────────
function AlertsBell({ version }) {
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const box = useDismiss(open, () => setOpen(false));

  const load = () => supabase.from('alerts').select('id, title, body, link, read, created_at').order('created_at', { ascending: false }).limit(12)
    .then(({ data }) => setList(data ?? []));
  useEffect(() => { load(); }, [version]);

  const unread = list.filter((a) => !a.read).length;
  const openAlert = async (a) => {
    setOpen(false);
    if (!a.read) { await supabase.from('alerts').update({ read: true }).eq('id', a.id); load(); }
    if (a.link) navigate(a.link);
  };
  const readAll = async () => {
    const ids = list.filter((a) => !a.read).map((a) => a.id);
    if (ids.length) await supabase.from('alerts').update({ read: true }).in('id', ids);
    load();
  };

  return (
    <div className="pop-wrap" ref={box}>
      <button className="top-btn" aria-label={`Alerts${unread ? `, ${unread} unread` : ''}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Bell size={19} />
        {unread > 0 && <span className="top-dot">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="pop right alerts-pop">
          <div className="pop-head"><b>Alerts</b>{unread > 0 && <button className="link small" onClick={readAll}>Mark all read</button>}</div>
          {list.length === 0 && <div className="pop-empty">No alerts yet. New opportunities, replies and booked meetings show up here.</div>}
          {list.map((a) => (
            <button key={a.id} className={a.read ? '' : 'unread'} onClick={() => openAlert(a)}>
              <span className="alert-text"><b>{a.title}</b>{a.body && <span className="small muted clamp2">{a.body}</span>}</span>
              <span className="small muted">{timeAgo(a.created_at)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function UserMenu({ session, onPassword }) {
  const { me, isAdmin, rolesOn, org } = useTeam();
  const [open, setOpen] = useState(false);
  const box = useDismiss(open, () => setOpen(false));
  const name = me?.name || session.user.email;
  return (
    <div className="pop-wrap" ref={box}>
      <button className="user-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="avatar" style={{ background: avatarColor(session.user.email) }}>{initials(name)}</span>
        <ChevronDown size={16} />
      </button>
      {open && (
        <div className="pop right user-pop">
          <div className="pop-user">
            <b className="ellipsis">{name}</b>
            <span className="small muted ellipsis">{session.user.email}</span>
            <span className="small muted"><Building2 size={12} className="inline-icon" /> {org?.name || 'My company'}{rolesOn ? ` · ${isAdmin ? 'Admin' : 'Rep'}` : ''}</span>
          </div>
          <Link to="/settings" onClick={() => setOpen(false)}><SettingsIcon size={15} /> Settings</Link>
          <button onClick={() => { setOpen(false); onPassword(); }}><KeyRound size={15} /> Change my password</button>
          <button onClick={() => supabase.auth.signOut()}><LogOut size={15} /> Sign out</button>
        </div>
      )}
    </div>
  );
}

export default function Layout({ session }) {
  const [counts, setCounts] = useState({ opps: 0, leads: 0, chats: 0, meetings: 0 });
  const [alertsVersion, setAlertsVersion] = useState(0);
  const [open, setOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { toasts, dismiss } = useAlerts();
  const { me, isAdmin, ready, rolesOn } = useTeam();

  useEffect(() => {
    const load = async () => {
      const now = new Date().toISOString();
      const [opps, leads, chats, meetings] = await Promise.all([
        supabase.from('opportunities').select('id', { count: 'exact', head: true }).eq('status', 'new').neq('kind', 'prospect'),
        supabase.from('leads').select('id', { count: 'exact', head: true }).not('stage', 'in', '("won","lost")'),
        supabase.from('conversations').select('id', { count: 'exact', head: true }).eq('unread', true).neq('status', 'closed'),
        // meetings still ahead, plus requests waiting for a time
        supabase.from('calls').select('id', { count: 'exact', head: true }).or(`status.eq.requested,and(status.eq.scheduled,scheduled_at.gte."${now}")`),
      ]);
      setCounts({ opps: opps.count ?? 0, leads: leads.count ?? 0, chats: chats.count ?? 0, meetings: meetings.count ?? 0 });
    };
    load();
    const ch = supabase
      .channel('layout-counts')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'calls' }, load)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'alerts' }, () => { load(); setAlertsVersion((v) => v + 1); })
      .subscribe();
    const t = setInterval(load, 120000);
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, []);

  const name = me?.name || session.user.email;

  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="brand">
          <Logo size={40} />
          <div>
            <div className="brand-name">PlinkMind</div>
            <div className="brand-sub">Sales Automation</div>
          </div>
          <button className="icon-btn light only-mobile" aria-label="Close menu" onClick={() => setOpen(false)}><X size={18} /></button>
        </div>
        <nav aria-label="Main">
          {NAV.filter((n) => !n.admin || isAdmin).map(({ to, label, icon: Icon, end, badge }) => (
            <NavLink key={to} to={to} end={end} onClick={() => setOpen(false)}
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
              <Icon size={20} />
              <span>{label}</span>
              {badge && counts[badge] > 0 && <span className="nav-badge">{counts[badge] > 999 ? '999+' : counts[badge]}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="avatar" style={{ background: avatarColor(session.user.email) }}>{initials(name)}</span>
          <div className="foot-who">
            <b className="ellipsis" title={session.user.email}>{name}</b>
            {rolesOn && <span>{isAdmin ? 'Admin' : 'Sales rep'}</span>}
          </div>
          <button className="icon-btn light" aria-label="Change my password" title="Change my password" onClick={() => setPwOpen(true)}><KeyRound size={17} /></button>
          <button className="icon-btn light" aria-label="Sign out" title="Sign out" onClick={() => supabase.auth.signOut()}><LogOut size={17} /></button>
        </div>
      </aside>
      {open && <div className="scrim only-mobile" onClick={() => setOpen(false)} />}

      <main className="main">
        <header className="topbar">
          <button className="top-btn only-mobile" aria-label="Open menu" onClick={() => setOpen(true)}><Menu size={20} /></button>
          <GlobalSearch />
          <span className="spacer" />
          <FeedbackButton />
          <AlertsBell version={alertsVersion} />
          <UserMenu session={session} onPassword={() => setPwOpen(true)} />
        </header>
        {ready && rolesOn && !me?.active ? (
          <div className="page">
            <div className="card narrow">
              <h2>Your access is turned off</h2>
              <p className="muted">Your account or your company&apos;s access is paused. Ask your company admin, or contact PlinkMind if the whole company is affected.</p>
            </div>
          </div>
        ) : (
          <Suspense fallback={<div className="page muted">Loading…</div>}><Outlet key={pathname.split('/')[1]} /></Suspense>
        )}
      </main>
      <AlertToasts toasts={toasts} onDismiss={dismiss} onOpen={(t) => { dismiss(t.id); if (t.link) navigate(t.link); }} />
      {pwOpen && <ChangePassword onClose={() => setPwOpen(false)} />}
    </div>
  );
}

// Change my password: everyone, e.g. after signing in with the password PlinkMind sent
function ChangePassword({ onClose }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setErr('');
    if (pw.length < 10 || !/[a-z]/i.test(pw) || !/\d/.test(pw)) return setErr('Use at least 10 characters, with letters and a number.');
    if (pw !== pw2) return setErr('The two passwords are not the same.');
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) setErr(/reauthenticat/i.test(error.message) ? 'For safety, sign out, sign in again, and then change the password.' : error.message);
    else setDone(true);
  };
  return (
    <Modal title="Change my password" onClose={onClose}
      footer={done ? <button className="btn primary" type="button" onClick={onClose}>Done</button>
        : <><button className="btn ghost" type="button" onClick={onClose}>Cancel</button><button className="btn primary" form="change-pw" disabled={busy}>{busy ? 'Saving…' : 'Save new password'}</button></>}>
      {done ? <p>Your password is changed. Use it next time you sign in.</p> : (
        <form id="change-pw" onSubmit={save}>
          <label className="field"><span>New password</span><input type="password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} /></label>
          <label className="field"><span>New password again</span><input type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
          {err && <div className="error">{err}</div>}
        </form>
      )}
    </Modal>
  );
}
