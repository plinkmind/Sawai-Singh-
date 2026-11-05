import { Suspense, useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, MessagesSquare, KanbanSquare, Send, TrendingUp, Boxes, CalendarDays, BookOpen, Code2, LogOut, Menu, X,
  Radar, PhoneCall, Building2, Rocket, Rss,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import Logo from '../components/Logo';
import AlertToasts, { useAlerts } from './AlertToasts';

// Sidebar, grouped by what you're doing. Add a page here and in App.jsx.
const NAV = [
  { section: 'Overview', items: [
    { to: '/setup', label: 'Get started', icon: Rocket, badge: 'setup' },
    { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/insights', label: 'Insights', icon: TrendingUp },
  ] },
  { section: 'Prospecting', items: [
    { to: '/opportunities', label: 'Opportunities', icon: Radar, badge: 'opps' },
    { to: '/find-clients', label: 'Find clients', icon: Building2 },
    { to: '/sources', label: 'Sources', icon: Rss },
    { to: '/outreach', label: 'Outreach', icon: Send },
  ] },
  { section: 'Sell', items: [
    { to: '/inbox', label: 'Inbox', icon: MessagesSquare, badge: 'inbox' },
    { to: '/calls', label: 'Calls', icon: PhoneCall, badge: 'calls' },
    { to: '/leads', label: 'Leads pipeline', icon: KanbanSquare },
  ] },
  { section: 'Setup', items: [
    { to: '/offerings', label: 'Offerings', icon: Boxes },
    { to: '/events', label: 'Events', icon: CalendarDays },
    { to: '/knowledge', label: 'Bot knowledge', icon: BookOpen },
    { to: '/widget', label: 'Website widget', icon: Code2 },
  ] },
];

export default function Layout({ session }) {
  const [counts, setCounts] = useState({ inbox: 0, opps: 0, calls: 0, setup: 0 });
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { toasts, dismiss } = useAlerts();

  useEffect(() => {
    const load = async () => {
      const startOfTomorrow = new Date(); startOfTomorrow.setHours(24, 0, 0, 0);
      const [inbox, opps, calls, settings] = await Promise.all([
        supabase.from('conversations').select('id', { count: 'exact', head: true }).eq('unread', true).neq('status', 'closed'),
        supabase.from('opportunities').select('id', { count: 'exact', head: true }).eq('status', 'new'),
        // calls still to make today, plus any waiting for a time
        supabase.from('calls').select('id', { count: 'exact', head: true })
          .or(`status.eq.requested,and(status.eq.scheduled,scheduled_at.lt."${startOfTomorrow.toISOString()}")`),
        supabase.from('bot_settings').select('setup_done').eq('id', 1).maybeSingle(),
      ]);
      setCounts({ inbox: inbox.count ?? 0, opps: opps.count ?? 0, calls: calls.count ?? 0, setup: settings.data && !settings.data.setup_done ? 1 : 0 });
    };
    load();
    const ch = supabase
      .channel('layout-counts')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'calls' }, load)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'alerts' }, load)
      .subscribe();
    const t = setInterval(load, 120000);
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, []);

  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="brand">
          <Logo size={36} />
          <div>
            <div className="brand-name">PlinkMind</div>
            <div className="brand-sub">Sales & Marketing</div>
          </div>
          <button className="icon-btn only-mobile" onClick={() => setOpen(false)}><X size={18} /></button>
        </div>
        <nav>
          {NAV.map(({ section, items }) => (
            <div key={section} className="nav-group">
              <div className="nav-section">{section}</div>
              {items.map(({ to, label, icon: Icon, end, badge }) => (
                <NavLink key={to} to={to} end={end} onClick={() => setOpen(false)}
                  className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
                  <Icon size={18} />
                  <span>{label}</span>
                  {badge && counts[badge] > 0 && <span className={`nav-badge ${badge === 'opps' ? 'soft' : ''}`}>{badge === 'setup' ? 'Start' : counts[badge]}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="user-email" title={session.user.email}>{session.user.email}</div>
          <button className="nav-item" onClick={() => supabase.auth.signOut()}>
            <LogOut size={18} /><span>Sign out</span>
          </button>
        </div>
      </aside>
      <main className="main">
        <div className="topbar only-mobile">
          <button className="icon-btn" onClick={() => setOpen(true)}><Menu size={20} /></button>
          <strong>PlinkMind Sales</strong>
        </div>
        <Suspense fallback={<div className="page muted">Loading…</div>}><Outlet /></Suspense>
      </main>
      <AlertToasts toasts={toasts} onDismiss={dismiss} onOpen={(t) => { dismiss(t.id); if (t.link) navigate(t.link); }} />
    </div>
  );
}
