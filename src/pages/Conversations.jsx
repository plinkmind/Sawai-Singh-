// AI Conversations: every conversation the sales agent has, in one place.
//   Inbox    — replies from prospects and chats from website visitors (the bot answers; you can take over)
//   Outreach — the follow-up sequences: who is due a message today
import { lazy, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MessagesSquare, Send } from 'lucide-react';

const Inbox = lazy(() => import('./Inbox'));
const Outreach = lazy(() => import('./Outreach'));

const TABS = [
  { key: 'inbox', label: 'Inbox', icon: MessagesSquare },
  { key: 'outreach', label: 'Outreach', icon: Send },
];

export default function Conversations() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'outreach' ? 'outreach' : 'inbox';
  return (
    <div className="conv-page">
      <div className="conv-tabs" role="tablist" aria-label="AI Conversations">
        <strong className="conv-title">AI Conversations</strong>
        {TABS.map(({ key, label, icon: Icon }) => (
          <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'on' : ''}
            onClick={() => setParams(key === 'inbox' ? {} : { tab: key })}>
            <Icon size={15} /> {label}
          </button>
        ))}
      </div>
      <Suspense fallback={<div className="page muted">Loading…</div>}>
        {tab === 'inbox' ? <Inbox /> : <Outreach />}
      </Suspense>
    </div>
  );
}
