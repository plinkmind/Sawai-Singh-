import { useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { supabase, SUPABASE_URL } from './lib/supabase';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Inbox from './pages/Inbox';
import Leads from './pages/Leads';
import Outreach from './pages/Outreach';
import Insights from './pages/Insights';
import Opportunities from './pages/Opportunities';
import Calls from './pages/Calls';
import Offerings from './pages/Offerings';
import Events from './pages/Events';
import Knowledge from './pages/Knowledge';
import WidgetSetup from './pages/WidgetSetup';
import ChatWidget from './pages/ChatWidget';
import SavePost from './pages/SavePost';
import Proposal from './pages/Proposal';
import FindClients from './pages/FindClients';
import SchoolsLanding from './marketing/SchoolsLanding';
import VrLabArticle from './marketing/VrLabArticle';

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
    <Routes>
      {/* public: embedded in plinkmind.world via widget.js */}
      <Route path="/chat" element={<ChatWidget />} />
      {/* public marketing pages (no login) */}
      <Route path="/schools" element={<SchoolsLanding />} />
      <Route path="/vr-lab-for-schools" element={<VrLabArticle />} />

      {session === undefined ? (
        <Route path="*" element={<div className="center-screen muted">Loading…</div>} />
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
          <Route path="opportunities" element={<Opportunities />} />
          <Route path="find-clients" element={<FindClients />} />
          <Route path="calls" element={<Calls />} />
          <Route path="offerings" element={<Offerings />} />
          <Route path="events" element={<Events />} />
          <Route path="knowledge" element={<Knowledge />} />
          <Route path="widget" element={<WidgetSetup />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
        </>
      )}
    </Routes>
  );
}
