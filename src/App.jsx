import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { supabase, SUPABASE_URL } from './lib/supabase';
import Layout from './components/Layout';
import Redirect from './components/Redirect';
import Login from './pages/Login';
import { AdminOnly, OwnerOnly, TeamProvider } from './lib/team';

// Each page is loaded only when it's opened, so the public chat widget and
// landing pages stay small and fast for website visitors.
//
// The app has six places (see NAV in components/Layout.jsx):
//   Dashboard · Opportunities · Leads · AI Conversations · Meetings · Automation · Settings
// Automation holds sources, organisation lists and the agents (pages/Automation.jsx).
// Everything else lives inside Settings (see SECTIONS in pages/Settings.jsx).
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Opportunities = lazy(() => import('./pages/Opportunities'));
const Leads = lazy(() => import('./pages/Leads'));
const Conversations = lazy(() => import('./pages/Conversations'));
const Calls = lazy(() => import('./pages/Calls'));
const Automation = lazy(() => import('./pages/Automation'));
const Settings = lazy(() => import('./pages/Settings'));
// inside Settings
const BusinessProfile = lazy(() => import('./pages/BusinessProfile'));
const Offerings = lazy(() => import('./pages/Offerings'));
const Knowledge = lazy(() => import('./pages/Knowledge'));
const Agents = lazy(() => import('./pages/Agents'));
const Sources = lazy(() => import('./pages/Sources'));
const FindClients = lazy(() => import('./pages/FindClients'));
const Insights = lazy(() => import('./pages/Insights'));
const EmailPerformance = lazy(() => import('./pages/EmailPerformance'));
const Team = lazy(() => import('./pages/Team'));
const WidgetSetup = lazy(() => import('./pages/WidgetSetup'));
const ClearData = lazy(() => import('./pages/ClearData'));
const Companies = lazy(() => import('./pages/Companies'));
const FeedbackInbox = lazy(() => import('./pages/FeedbackInbox'));
// full-page tools, opened from a lead or a bookmark
const SavePost = lazy(() => import('./pages/SavePost'));
const Proposal = lazy(() => import('./pages/Proposal'));
// public pages (no login)
const ChatWidget = lazy(() => import('./pages/ChatWidget'));

const PageLoading = () => <div className="center-screen muted">Loading…</div>;

// where the pages of the old menu went
const MOVED = {
  inbox: '/conversations',
  outreach: '/conversations',
  calls: '/meetings',
  setup: '/settings',
  agents: '/automation/agents',
  offerings: '/settings/offerings',
  knowledge: '/settings/knowledge',
  sources: '/automation',
  'find-clients': '/automation/lists',
  insights: '/settings/insights',
  'email-performance': '/settings/email-performance',
  team: '/settings/team',
  widget: '/settings/widget',
  events: '/settings',
};

export default function App() {
  const [session, setSession] = useState(undefined);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  if (!SUPABASE_URL) {
    return (
      <div className="center-screen">
        <div className="card narrow">
          <h2>Setup needed</h2>
          <p className="muted">Create a <code>.env</code> file from <code>.env.example</code> with your Supabase URL and key, then restart.</p>
        </div>
      </div>
    );
  }

  return (
    <TeamProvider session={session}>
    <Suspense fallback={<PageLoading />}>
    <Routes>
      {/* public: embedded in each client's website via widget.js */}
      <Route path="/chat" element={<ChatWidget />} />
      <Route path="/c/:token" element={<ChatLink />} />

      {session === undefined ? (
        <Route path="*" element={<PageLoading />} />
      ) : !session ? (
        <Route path="*" element={<Login />} />
      ) : (
        <>
        {/* full-page tools without the sidebar */}
        <Route path="/save" element={<SavePost />} />
        <Route path="/proposal/:id" element={<Proposal />} />
        <Route element={<Layout session={session} />}>
          <Route index element={<Dashboard />} />
          <Route path="opportunities" element={<Opportunities />} />
          <Route path="leads" element={<Leads />} />
          <Route path="conversations" element={<Conversations />} />
          <Route path="meetings" element={<Calls />} />
          {/* Automation is for admins only: team members don't see it in the menu, and can't open it */}
          <Route path="automation" element={<AdminOnly><Automation /></AdminOnly>}>
            <Route index element={<Sources />} />
            <Route path="lists" element={<FindClients />} />
            <Route path="agents" element={<Agents />} />
            <Route path="*" element={<Navigate to="/automation" replace />} />
          </Route>
          <Route path="settings" element={<Settings />}>
            <Route index element={<AdminOnly><BusinessProfile /></AdminOnly>} />
            <Route path="offerings" element={<AdminOnly><Offerings /></AdminOnly>} />
            <Route path="knowledge" element={<AdminOnly><Knowledge /></AdminOnly>} />
            {/* moved to Automation: older links keep working */}
            <Route path="agents" element={<Redirect to="/automation/agents" />} />
            <Route path="sources" element={<Redirect to="/automation" />} />
            <Route path="find-clients" element={<Redirect to="/automation/lists" />} />
            <Route path="insights" element={<Insights />} />
            <Route path="email-performance" element={<EmailPerformance />} />
            <Route path="team" element={<AdminOnly><Team /></AdminOnly>} />
            <Route path="widget" element={<AdminOnly><WidgetSetup /></AdminOnly>} />
            <Route path="data" element={<AdminOnly><ClearData /></AdminOnly>} />
            <Route path="companies" element={<AdminOnly><OwnerOnly><Companies /></OwnerOnly></AdminOnly>} />
            <Route path="feedback" element={<AdminOnly><OwnerOnly><FeedbackInbox /></OwnerOnly></AdminOnly>} />
            <Route path="*" element={<Navigate to="/settings" replace />} />
          </Route>
          {Object.entries(MOVED).map(([from, to]) => <Route key={from} path={from} element={<Redirect to={to} />} />)}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
        </>
      )}
    </Routes>
    </Suspense>
    </TeamProvider>
  );
}

// the short link in the bot's emails (/c/<token>) → the chat for that opportunity, starting with "Book a call"
function ChatLink() {
  const { token } = useParams();
  const ok = /^[a-f0-9]{16}$/.test(token ?? '');
  return <Navigate to={ok ? `/chat?page=opp-${token}&start=${encodeURIComponent('Book a call')}` : '/chat'} replace />;
}
