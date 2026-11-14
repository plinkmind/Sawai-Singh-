import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { supabase, SUPABASE_URL } from './lib/supabase';
import Layout from './components/Layout';
import Login from './pages/Login';
import { AdminOnly, TeamProvider } from './lib/team';

// Each page is loaded only when it's opened, so the public chat widget and
// landing pages stay small and fast for website visitors.
const GetStarted = lazy(() => import('./pages/GetStarted'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Insights = lazy(() => import('./pages/Insights'));
const Opportunities = lazy(() => import('./pages/Opportunities'));
const FindClients = lazy(() => import('./pages/FindClients'));
const Sources = lazy(() => import('./pages/Sources'));
const Outreach = lazy(() => import('./pages/Outreach'));
const Inbox = lazy(() => import('./pages/Inbox'));
const Calls = lazy(() => import('./pages/Calls'));
const Leads = lazy(() => import('./pages/Leads'));
const Offerings = lazy(() => import('./pages/Offerings'));
const Events = lazy(() => import('./pages/Events'));
const Knowledge = lazy(() => import('./pages/Knowledge'));
const WidgetSetup = lazy(() => import('./pages/WidgetSetup'));
const Team = lazy(() => import('./pages/Team'));
const EmailPerformance = lazy(() => import('./pages/EmailPerformance'));
const Agents = lazy(() => import('./pages/Agents'));
const SavePost = lazy(() => import('./pages/SavePost'));
const Proposal = lazy(() => import('./pages/Proposal'));
// public pages (no login)
const ChatWidget = lazy(() => import('./pages/ChatWidget'));
const SchoolsLanding = lazy(() => import('./marketing/SchoolsLanding'));
const VrLabArticle = lazy(() => import('./marketing/VrLabArticle'));

const PageLoading = () => <div className="center-screen muted">Loading…</div>;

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
      {/* public: embedded in plinkmind.world via widget.js */}
      <Route path="/chat" element={<ChatWidget />} />
      {/* public marketing pages (no login) */}
      <Route path="/schools" element={<SchoolsLanding />} />
      <Route path="/vr-lab-for-schools" element={<VrLabArticle />} />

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
          <Route path="inbox" element={<Inbox />} />
          <Route path="leads" element={<Leads />} />
          <Route path="outreach" element={<Outreach />} />
          <Route path="insights" element={<Insights />} />
          <Route path="email-performance" element={<EmailPerformance />} />
          <Route path="team" element={<AdminOnly><Team /></AdminOnly>} />
          <Route path="setup" element={<AdminOnly><GetStarted /></AdminOnly>} />
          <Route path="agents" element={<Agents />} />
          <Route path="opportunities" element={<Opportunities />} />
          <Route path="sources" element={<AdminOnly><Sources /></AdminOnly>} />
          <Route path="find-clients" element={<FindClients />} />
          <Route path="calls" element={<Calls />} />
          <Route path="offerings" element={<AdminOnly><Offerings /></AdminOnly>} />
          <Route path="events" element={<AdminOnly><Events /></AdminOnly>} />
          <Route path="knowledge" element={<AdminOnly><Knowledge /></AdminOnly>} />
          <Route path="widget" element={<AdminOnly><WidgetSetup /></AdminOnly>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
        </>
      )}
    </Routes>
    </Suspense>
    </TeamProvider>
  );
}
