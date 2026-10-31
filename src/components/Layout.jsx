import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  LayoutDashboard, MessagesSquare, KanbanSquare, Send, TrendingUp, Boxes, CalendarDays, BookOpen, Code2, LogOut, Menu, X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import Logo from '../components/Logo';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/inbox', label: 'Inbox', icon: MessagesSquare, badge: true },
  { to: '/leads', label: 'Leads pipeline', icon: KanbanSquare },
  { to: '/outreach', label: 'Outreach', icon: Send },
  { to: '/insights', label: 'Insights', icon: TrendingUp },
  { to: '/offerings', label: 'Offerings', icon: Boxes },
  { to: '/events', label: 'Events', icon: CalendarDays },
  { to: '/knowledge', label: 'Bot knowledge', icon: BookOpen },
  { to: '/widget', label: 'Website widget', icon: Code2 },
];

export default function Layout({ session }) {
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const load = async () => {
      const { count } = await supabase
        .from('conversations')
        .select('id', { count: 'exact', head: true })
        .eq('unread', true)
        .neq('status', 'closed');
      setUnread(count ?? 0);
    };
    load();
    const ch = supabase
      .channel('layout-unread')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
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
          {NAV.map(({ to, label, icon: Icon, end, badge }) => (
            <NavLink key={to} to={to} end={end} onClick={() => setOpen(false)}
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
              <Icon size={18} />
              <span>{label}</span>
              {badge && unread > 0 && <span className="nav-badge">{unread}</span>}
            </NavLink>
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
        <Outlet />
      </main>
    </div>
  );
}
