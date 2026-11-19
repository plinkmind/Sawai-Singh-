import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bookmark, Copy, Check, ExternalLink, BrainCircuit, CalendarClock, AtSign, Phone } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { draftFor } from '../finder/drafts';
import Logo from '../components/Logo';

// Opened by the "Save to PlinkMind" browser button (or directly): saves a post you found while
// browsing LinkedIn, Facebook, Instagram or any site as an opportunity, scores it and writes your reply.
export default function SavePost() {
  const [params] = useSearchParams();
  const [form, setForm] = useState({
    url: params.get('u') ?? '',
    title: (params.get('t') ?? '').replace(/\s*\|\s*(LinkedIn|Facebook|Instagram).*$/i, ''),
    text: params.get('s') ?? '',
    offering_id: '',
  });
  const [offerings, setOfferings] = useState([]);
  const [settings, setSettings] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState('');

  useEffect(() => {
    supabase.from('offerings').select('id, name, description, category').eq('active', true).order('created_at').then(({ data }) => setOfferings(data ?? []));
    supabase.from('bot_settings').select('*').eq('id', 1).maybeSingle().then(({ data }) => setSettings(data ?? {}));
  }, []);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const { data, error: err } = await supabase.functions.invoke('finder', { body: { action: 'save_post', ...form, offering_id: form.offering_id || null } });
    let msg = data?.error;
    if (err) { try { msg = (await err.context?.json?.())?.error || err.message; } catch { msg = err.message; } }
    setBusy(false);
    if (msg) return setError(msg);
    setResult(data);
  };

  const copy = async (key, text) => {
    try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(''), 1500); } catch { /* blocked */ }
  };

  const o = result?.opportunity;
  const offering = o && offerings.find((x) => x.id === o.offering_id);
  const draft = o ? draftFor(o, offering, settings, '') : null;

  return (
    <div className="save-page">
      <div className="save-head"><Logo size={28} /><b>Save to PlinkMind</b></div>

      {!o ? (
        <form className="card" onSubmit={save}>
          <p className="small muted" style={{ marginTop: 0 }}>
            Saves this post as an opportunity, checks how well it matches your offerings and writes a reply for you.
            Tip: select the post's text before clicking the button, and it is filled in here.
          </p>
          <label className="field"><span>Page address</span>
            <input required value={form.url} placeholder="https://www.linkedin.com/posts/…" onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))} />
          </label>
          <label className="field"><span>Title</span>
            <input value={form.title} placeholder="e.g. Hospital in Jaipur looking for a CCTV vendor" onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
          </label>
          <label className="field"><span>What they need (paste the post text)</span>
            <textarea rows={7} value={form.text} placeholder="Paste the post: what they need, where, contact details, last date…" onChange={(e) => setForm((f) => ({ ...f, text: e.target.value }))} />
          </label>
          <label className="field"><span>Offering (optional — found automatically)</span>
            <select value={form.offering_id} onChange={(e) => setForm((f) => ({ ...f, offering_id: e.target.value }))}>
              <option value="">Find automatically</option>
              {offerings.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          {error && <div className="error">{error}</div>}
          <button className="btn primary" disabled={busy}><Bookmark size={16} /> {busy ? 'Saving & checking…' : 'Save to PlinkMind'}</button>
        </form>
      ) : (
        <div className="card">
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <span className={`score ${o.match_score >= 70 ? 'hot' : o.match_score >= 50 ? 'warm' : ''}`}>{o.match_score}% match</span>
            {offering && <span className="tag">{offering.name}</span>}
            {result.already && <span className="tag muted-tag">Already saved before</span>}
          </div>
          <h3 style={{ margin: '10px 0 4px' }}>{o.title}</h3>
          {o.ai_fit && <div className={`ai-line ${o.ai_fit}`}><BrainCircuit size={13} /> AI: {o.ai_fit === 'yes' ? 'good fit' : o.ai_fit} {o.ai_reason ? `— ${o.ai_reason}` : ''}</div>}
          <div className="small" style={{ display: 'grid', gap: 4, margin: '8px 0' }}>
            {o.deadline && <span><CalendarClock size={13} className="inline-icon" /> Last date: {new Date(o.deadline).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span>}
            {o.contact_email && <span><AtSign size={13} className="inline-icon" /> {o.contact_email}</span>}
            {o.contact_phone && <span><Phone size={13} className="inline-icon" /> {o.contact_phone}</span>}
          </div>
          <label className="field"><span>Your reply (comment / message on the platform)</span>
            <textarea rows={6} readOnly value={draft.reply} />
          </label>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <button className="btn primary" onClick={() => copy('reply', draft.reply)}>{copied === 'reply' ? <Check size={15} /> : <Copy size={15} />} {copied === 'reply' ? 'Copied' : 'Copy reply'}</button>
            {o.contact_email && <button className="btn" onClick={() => copy('email', `${draft.subject}\n\n${draft.body}`)}>{copied === 'email' ? <Check size={15} /> : <Copy size={15} />} Copy email</button>}
            <a className="btn" href="/opportunities" target="_blank" rel="noreferrer"><ExternalLink size={15} /> Open in app</a>
            <button className="btn ghost" onClick={() => window.close()}>Close</button>
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>
            {o.contact_email && o.match_score >= (settings.autopilot_min_score ?? 50) && settings.autopilot_on
              ? 'Autopilot will email them within 15 minutes (working hours). Or reply yourself now.'
              : 'Paste the reply on the platform yourself — that keeps your account safe.'}
          </p>
        </div>
      )}
    </div>
  );
}
