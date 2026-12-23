// Settings: everything that is set up once, or looked at now and then.
// Daily work is in the main menu, sources and agents in Automation; the rest lives here.
import { Suspense } from 'react';
import { NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { Building2, Boxes, BookOpen, TrendingUp, MailCheck, Users, Code2, Trash2, Briefcase, MessageSquare } from 'lucide-react';
import { useTeam } from '../lib/team';

// Add a settings page here and in App.jsx. admin: true → only admins see it; owner: true → only the owner of the app.
export const SECTIONS = [
  { group: 'Your business', items: [
    { to: '/settings', end: true, label: 'Business profile', icon: Building2, admin: true, hint: 'Website, what you sell, where' },
    { to: '/settings/offerings', label: 'Offerings', icon: Boxes, admin: true, hint: 'Prices, use cases, keywords' },
    { to: '/settings/knowledge', label: 'Bot knowledge', icon: BookOpen, admin: true, hint: 'Company, chatbot, email, Autopilot, channels' },
  ] },
  { group: 'Reports', items: [
    { to: '/settings/insights', label: 'Insights', icon: TrendingUp },
    { to: '/settings/email-performance', label: 'Email performance', icon: MailCheck },
  ] },
  { group: 'Data', items: [
    { to: '/settings/data', label: 'Clear data', icon: Trash2, admin: true, hint: 'Delete leads, opportunities, chats… and start fresh' },
  ] },
  { group: 'PlinkMind', items: [
    { to: '/settings/companies', label: 'Companies', icon: Briefcase, admin: true, owner: true, hint: 'Create and manage customer companies' },
    { to: '/settings/feedback', label: 'Feedback', icon: MessageSquare, admin: true, owner: true, hint: 'What your customer companies tell you' },
  ] },
  { group: 'Optional', items: [
    { to: '/settings/team', label: 'Team', icon: Users, admin: true },
    { to: '/settings/widget', label: 'Website widget', icon: Code2, admin: true },
  ] },
];

export default function Settings() {
  const { isAdmin, isOwner, ready } = useTeam();
  const { pathname } = useLocation();
  const groups = SECTIONS
    .map((g) => ({ ...g, items: g.items.filter((i) => (isAdmin || !i.admin) && (isOwner || !i.owner)) }))
    .filter((g) => g.items.length);
  // a rep has no Business profile: open the first page they can see
  if (ready && !isAdmin && pathname.replace(/\/$/, '') === '/settings') return <Navigate to="/settings/insights" replace />;

  return (
    <div className="settings">
      <nav className="settings-nav" aria-label="Settings">
        <div className="settings-title">Settings</div>
        {groups.map((g) => (
          <div key={g.group} className="settings-group">
            <div className="settings-group-name">{g.group}</div>
            {g.items.map(({ to, end, label, icon: Icon, hint }) => (
              <NavLink key={to} to={to} end={end} title={hint} className={({ isActive }) => `settings-link ${isActive ? 'active' : ''}`}>
                <Icon size={16} /> <span>{label}</span>
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <div className="settings-body">
        <Suspense fallback={<div className="page muted">Loading…</div>}><Outlet /></Suspense>
      </div>
    </div>
  );
}
