// AI Conversations: every conversation the sales agent has, in one place.
//   Inbox    — replies from prospects and chats from website visitors (the bot answers; you can take over)
//   Outreach — the follow-up sequences: who is due a message today
import { lazy, Suspense } from 'react';

const Inbox = lazy(() => import('./Inbox'));

// AI Conversations: every chat (website, WhatsApp, Messenger, Instagram) and every email thread
// started by Autopilot, in one inbox. (Old links with ?tab=outreach open the same inbox.)
export default function Conversations() {
  return (
    <div className="conv-page">
      <div className="conv-tabs" aria-label="AI Conversations">
        <strong className="conv-title">AI Conversations</strong>
      </div>
      <Suspense fallback={<div className="page muted">Loading…</div>}>
        <Inbox />
      </Suspense>
    </div>
  );
}
