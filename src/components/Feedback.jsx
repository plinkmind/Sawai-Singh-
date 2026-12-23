// "Feedback" in the top bar: any user of any company writes to the owner of PlinkMind Sales.
// It reaches the owner at once (alert + email); the owner's answer shows here, under "Your earlier feedback".
// Opened by the button, or by an alert link with ?feedback=1.
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { MessageSquarePlus, Star } from 'lucide-react';
import Modal from './Modal';
import { invokeFn } from './AutopilotSettings';
import { supabase, timeAgo } from '../lib/supabase';

const KINDS = [
  { key: 'idea', label: 'Idea', hint: 'Something that would make it better' },
  { key: 'problem', label: 'Problem', hint: 'Something is wrong or confusing' },
  { key: 'question', label: 'Question', hint: 'Something you want to know' },
  { key: 'praise', label: 'Praise', hint: 'Something you like' },
];
const STATUS = { new: 'Sent', seen: 'Read', planned: 'Planned', done: 'Done' };

export default function FeedbackButton() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  // an alert "PlinkMind answered your feedback" links here
  useEffect(() => {
    if (new URLSearchParams(search).get('feedback') === '1') {
      setOpen(true);
      navigate(pathname, { replace: true });
    }
  }, [search, pathname, navigate]);

  return (
    <>
      <button className="top-btn feedback-btn" onClick={() => setOpen(true)} aria-label="Send feedback" title="Send feedback to PlinkMind">
        <MessageSquarePlus size={18} /><span className="feedback-label">Feedback</span>
      </button>
      {open && <FeedbackWindow page={pathname} onClose={() => setOpen(false)} />}
    </>
  );
}

function FeedbackWindow({ page, onClose }) {
  const [kind, setKind] = useState('idea');
  const [message, setMessage] = useState('');
  const [rating, setRating] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [sent, setSent] = useState(false);
  const [history, setHistory] = useState(null);

  const loadHistory = () => supabase.from('feedback').select('id, kind, message, status, reply, replied_at, created_at')
    .order('created_at', { ascending: false }).limit(10)
    .then(({ data }) => setHistory(data ?? []));
  useEffect(() => { loadHistory(); }, []);

  const send = async (e) => {
    e.preventDefault();
    if (message.trim().length < 3) { setErr('Write a few words first.'); return; }
    setBusy(true); setErr('');
    try {
      await invokeFn('notify', { action: 'send_feedback', kind, message, page, rating: rating || null });
      setSent(true); setMessage(''); setRating(0);
      loadHistory();
    } catch (x) {
      setErr(x.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Send feedback" onClose={onClose} footer={sent
      ? <button className="btn primary" onClick={onClose}>Close</button>
      : <>
          <button className="btn ghost" type="button" onClick={onClose}>Cancel</button>
          <button className="btn primary" type="submit" form="feedback-form" disabled={busy}>{busy ? 'Sending…' : 'Send'}</button>
        </>}>
      {sent ? (
        <div className="feedback-sent" role="status">
          <b>Thank you, it's sent.</b>
          <p className="small muted">The PlinkMind team reads every message. Their answer will appear here and in your alerts.</p>
          <button className="btn sm ghost" type="button" onClick={() => setSent(false)}>Send more feedback</button>
        </div>
      ) : (
        <form id="feedback-form" onSubmit={send}>
          <fieldset className="feedback-kinds">
            <legend className="small muted">What is it about?</legend>
            <div className="chips">
              {KINDS.map((k) => (
                <button key={k.key} type="button" className={`chip ${kind === k.key ? 'on' : ''}`} aria-pressed={kind === k.key} title={k.hint} onClick={() => setKind(k.key)}>{k.label}</button>
              ))}
            </div>
          </fieldset>
          <label className="field">
            <span>{KINDS.find((k) => k.key === kind)?.hint}</span>
            <textarea rows={5} maxLength={4000} value={message} onChange={(e) => setMessage(e.target.value)} autoFocus
              placeholder={kind === 'problem' ? 'What happened, and what did you expect? (We know which page you are on.)' : 'Write it in your own words…'} />
          </label>
          <div className="feedback-rating" role="radiogroup" aria-label="How happy are you with PlinkMind? (optional)">
            <span className="small muted">How happy are you with PlinkMind? (optional)</span>
            <div>
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} of 5`} className={`star ${n <= rating ? 'on' : ''}`} onClick={() => setRating(rating === n ? 0 : n)}>
                  <Star size={20} />
                </button>
              ))}
            </div>
          </div>
          {err && <p className="error small" role="alert">{err}</p>}
        </form>
      )}
      {history?.length > 0 && (
        <div className="feedback-history">
          <h4>Your company's earlier feedback</h4>
          <ul>
            {history.map((f) => (
              <li key={f.id}>
                <div className="small muted">{KINDS.find((k) => k.key === f.kind)?.label ?? 'Feedback'} · {timeAgo(f.created_at)} · <span className={`tag ${f.status === 'done' ? '' : 'muted-tag'}`}>{STATUS[f.status] ?? f.status}</span></div>
                <p className="feedback-msg">{f.message}</p>
                {f.reply && <p className="feedback-reply"><b>PlinkMind:</b> {f.reply}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
