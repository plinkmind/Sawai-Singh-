// Settings → Feedback (only the owner of PlinkMind Sales).
// Everything customer companies sent with the Feedback button, newest first.
// Mark it Read / Planned / Done, and answer: the company sees the answer in its Feedback window and alerts.
import { useEffect, useMemo, useState } from 'react';
import { MessageSquare, RefreshCw, Star } from 'lucide-react';
import { invokeFn } from '../components/AutopilotSettings';
import { timeAgo } from '../lib/supabase';

const KIND = { idea: 'Idea', problem: 'Problem', question: 'Question', praise: 'Praise' };
const KIND_TAG = { problem: 'warn-tag', idea: 'blue-tag', question: 'muted-tag', praise: 'hot-tag' };
const STATUS = [
  { key: 'new', label: 'New' },
  { key: 'seen', label: 'Read' },
  { key: 'planned', label: 'Planned' },
  { key: 'done', label: 'Done' },
];

export default function FeedbackInbox() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [show, setShow] = useState('open'); // open = new + read + planned
  const [kind, setKind] = useState('');
  const [company, setCompany] = useState('');

  const load = () => invokeFn('notify', { action: 'owner_feedback' })
    .then((r) => { setRows(r.feedback ?? []); setErr(''); })
    .catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const companies = useMemo(() => [...new Set((rows ?? []).map((r) => r.company))].sort(), [rows]);
  const shown = (rows ?? []).filter((r) =>
    (show === 'all' || (show === 'open' ? r.status !== 'done' : r.status === show))
    && (!kind || r.kind === kind) && (!company || r.company === company));
  const counts = useMemo(() => {
    const c = { new: 0, open: 0 };
    for (const r of rows ?? []) { if (r.status === 'new') c.new++; if (r.status !== 'done') c.open++; }
    return c;
  }, [rows]);
  const ratings = (rows ?? []).filter((r) => r.rating);
  const avg = ratings.length ? (ratings.reduce((a, r) => a + r.rating, 0) / ratings.length).toFixed(1) : null;

  const saved = (f) => setRows((all) => all.map((r) => (r.id === f.id ? { ...r, ...f } : r)));

  return (
    <div>
      <div className="page-head">
        <div>
          <h2><MessageSquare size={20} className="inline-icon" /> Feedback</h2>
          <p className="muted small">What your customer companies send with the Feedback button. You also get each one as an alert and an email (to your alert emails in Bot knowledge).</p>
        </div>
        <button className="btn sm ghost" onClick={load}><RefreshCw size={14} /> Refresh</button>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {rows && (
        <p className="small muted">
          {counts.new} new · {counts.open} open · {rows.length} in total{avg && <> · average rating <b>{avg}</b>/5 from {ratings.length}</>}
        </p>
      )}
      <div className="filters-row">
        <div className="chips" role="group" aria-label="Show">
          {[['open', 'Open'], ...STATUS.map((s) => [s.key, s.label]), ['all', 'All']].map(([k, l]) => (
            <button key={k} type="button" className={`chip ${show === k ? 'on' : ''}`} aria-pressed={show === k} onClick={() => setShow(k)}>{l}</button>
          ))}
        </div>
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind">
          <option value="">Every kind</option>
          {Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select value={company} onChange={(e) => setCompany(e.target.value)} aria-label="Company">
          <option value="">Every company</option>
          {companies.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      {!rows ? <p className="muted">Loading…</p> : shown.length === 0 ? (
        <div className="empty">{rows.length ? 'Nothing here with these filters.' : 'No feedback yet. When a company presses Feedback in its dashboard, it appears here.'}</div>
      ) : (
        <div className="feedback-list">{shown.map((f) => <Item key={f.id} f={f} onSaved={saved} />)}</div>
      )}
    </div>
  );
}

function Item({ f, onSaved }) {
  const [reply, setReply] = useState(f.reply ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async (patch) => {
    setBusy(true); setErr('');
    try {
      const r = await invokeFn('notify', { action: 'owner_feedback_update', id: f.id, ...patch });
      onSaved(r.feedback);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={`feedback-item ${f.status === 'new' ? 'is-new' : ''}`}>
      <header>
        <b>{f.company}</b>
        <span className={`tag ${KIND_TAG[f.kind] ?? ''}`}>{KIND[f.kind] ?? f.kind}</span>
        {f.rating && <span className="small" aria-label={`${f.rating} of 5`}>{Array.from({ length: f.rating }, (_, i) => <Star key={i} size={12} className="inline-icon star-fill" />)}</span>}
        <span className="small muted">{f.name ? `${f.name} · ` : ''}<a className="link" href={`mailto:${f.email}`}>{f.email}</a> · {timeAgo(f.created_at)}{f.page ? ` · on ${f.page}` : ''}</span>
      </header>
      <p className="feedback-msg">{f.message}</p>
      {f.reply && f.replied_at && <p className="small muted">You answered {timeAgo(f.replied_at)}.</p>}
      <label className="field" style={{ marginTop: 10, marginBottom: 6 }}>
        <span className="small">Your answer (the company sees it)</span>
        <textarea rows={2} maxLength={4000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Thanks — we'll…" />
      </label>
      <div className="feedback-actions">
        <button className="btn sm primary" disabled={busy || reply.trim() === (f.reply ?? '')} onClick={() => save({ reply })}>{f.reply ? 'Update answer' : 'Send answer'}</button>
        <span className="small muted">Status:</span>
        {STATUS.map((s) => (
          <button key={s.key} type="button" className={`chip ${f.status === s.key ? 'on' : ''}`} aria-pressed={f.status === s.key} disabled={busy} onClick={() => save({ status: s.key })}>{s.label}</button>
        ))}
      </div>
      {err && <p className="error small" role="alert">{err}</p>}
    </article>
  );
}
