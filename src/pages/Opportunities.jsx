import { useEffect, useMemo, useState } from 'react';
import {
  Radar, RefreshCw, Mail, ExternalLink, Copy, Check, X, Plus, Pencil, Trash2, FlaskConical, CheckCircle2, Ban,
  Phone, AtSign, Info,
} from 'lucide-react';
import { supabase, timeAgo } from '../lib/supabase';
import Modal from '../components/Modal';
import { Field } from '../components/CrudPage';
import { draftFor, ALERT_IDEAS } from '../finder/drafts';

const TABS = [
  { key: 'new', label: 'New' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'dismissed', label: 'Not relevant' },
  { key: 'sources', label: 'Sources' },
];

function readName() { try { return localStorage.getItem('pm_outreach_name') ?? ''; } catch { return ''; } }

function CopyBtn({ text, label }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className="btn sm" onClick={async () => {
      try { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 1500); } catch { /* blocked */ }
    }}>{ok ? <Check size={14} /> : <Copy size={14} />} {ok ? 'Copied' : label}</button>
  );
}

const scoreCls = (s) => (s >= 70 ? 'hot' : s >= 50 ? 'warm' : '');

// invoke an edge function and turn errors into readable text
async function invoke(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch { /* keep message */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

// ───────────── One opportunity card ─────────────
function OppCard({ o, offering, onWrite, onContacted, onDismiss, onRestore, onBlock, settings }) {
  const draft = draftFor(o, offering, settings, readName());
  return (
    <div className="card opp">
      <div className="opp-top">
        <span className={`score ${scoreCls(o.match_score)}`} title="How well this matches your offerings">{o.match_score}% match</span>
        {offering && <span className="tag">{offering.name}</span>}
        <span className="small muted">{o.source_name} · {timeAgo(o.published_at || o.created_at)}</span>
        {o.budget && <span className="tag muted-tag">{o.budget}</span>}
      </div>
      <a className="opp-title" href={o.url} target="_blank" rel="noreferrer">{o.title}</a>
      {o.summary && <p className="clamp opp-summary">{o.summary}</p>}
      <div className="opp-meta">
        {o.matched?.length > 0 && <span className="small muted">Matched: {o.matched.slice(0, 5).join(', ')}</span>}
        {o.contact_email && <span className="small"><AtSign size={12} className="inline-icon" /> {o.contact_email}</span>}
        {o.contact_phone && <span className="small"><Phone size={12} className="inline-icon" /> {o.contact_phone}</span>}
        {o.status === 'contacted' && o.sent_at && <span className="small green-text"><CheckCircle2 size={12} className="inline-icon" /> Emailed {timeAgo(o.sent_at)}</span>}
      </div>
      <div className="otask-actions">
        {o.status === 'new' && (
          <>
            <button className="btn sm primary" onClick={() => onWrite(o, draft)}><Mail size={14} /> Write email</button>
            <CopyBtn text={draft.reply} label="Copy reply" />
            <a className="btn sm" href={o.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open source</a>
            <span className="spacer" />
            <button className="btn sm ghost" onClick={() => onContacted(o)} title="You replied on the website or by phone">Mark contacted</button>
            <button className="btn sm ghost danger" onClick={() => onDismiss(o)}><X size={14} /> Not relevant</button>
          </>
        )}
        {o.status === 'contacted' && (
          <>
            <a className="btn sm" href={o.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open source</a>
            {o.lead_id && <a className="btn sm" href="/leads">Open in Leads</a>}
            <span className="spacer" />
            {o.contact_email && <button className="btn sm ghost danger" onClick={() => onBlock(o)} title="They replied no"><Ban size={14} /> They said no</button>}
          </>
        )}
        {o.status === 'dismissed' && <button className="btn sm ghost" onClick={() => onRestore(o)}>Move back to New</button>}
      </div>
    </div>
  );
}

// ───────────── Sources tab ─────────────
const sourceFields = [
  { key: 'name', label: 'Name', required: true, placeholder: 'e.g. Google Alert · VR lab tender' },
  { key: 'kind', label: 'Type', type: 'select', options: [{ value: 'rss', label: 'Google Alert / RSS feed' }, { value: 'freelancer', label: 'Freelancer.com search' }] },
  { key: 'url', label: 'Feed address (for Google Alert / RSS)', type: 'url', placeholder: 'https://www.google.com/alerts/feeds/…' },
  { key: 'query', label: 'Search words (for Freelancer)', placeholder: 'e.g. 360 virtual tour' },
  { key: 'offering_id', label: 'Usually about this offering (optional)', type: 'select' },
  { key: 'active', label: 'Active — check this source automatically', type: 'checkbox' },
];

function Sources({ offerings }) {
  const [rows, setRows] = useState([]);
  const [editing, setEditing] = useState(null);
  const [testing, setTesting] = useState(null);
  const [error, setError] = useState('');

  const load = async () => {
    const { data, error } = await supabase.from('opportunity_sources').select('*').order('created_at');
    if (error) setError(error.message);
    setRows(data ?? []);
  };
  useEffect(() => { load(); }, []);

  const save = async (e) => {
    e.preventDefault();
    setError('');
    const { id, created_at, last_fetched_at, last_found, last_error, ...f } = editing;
    if (f.kind === 'rss' && !/^https?:\/\//.test(f.url ?? '')) return setError('Paste the feed address (starts with https://).');
    if (f.kind === 'freelancer' && !f.query?.trim()) return setError('Add search words.');
    const res = id ? await supabase.from('opportunity_sources').update(f).eq('id', id) : await supabase.from('opportunity_sources').insert(f);
    if (res.error) return setError(res.error.message);
    setEditing(null);
    load();
  };

  const test = async (src) => {
    setTesting({ src, loading: true });
    try {
      const r = await invoke('finder', { action: 'test', kind: src.kind, url: src.url, query: src.query, offering_id: src.offering_id });
      setTesting({ src, result: r });
    } catch (err) {
      setTesting({ src, error: err.message });
    }
  };

  const remove = async (src) => {
    if (!confirm(`Delete source "${src.name}"? Opportunities it already found are kept.`)) return;
    await supabase.from('opportunity_sources').delete().eq('id', src.id);
    load();
  };

  const offName = (id) => offerings.find((o) => o.id === id)?.name;
  const opts = { offering_id: offerings.map((o) => ({ value: o.id, label: o.name })) };

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <p className="muted" style={{ margin: 0 }}>Where the finder looks. It checks every active source every 3 hours.</p>
        <button className="btn primary" onClick={() => setEditing({ kind: 'rss', active: true })}><Plus size={16} /> Add source</button>
      </div>
      {error && !editing && <div className="error">{error}</div>}

      <div className="grid-cards">
        {rows.map((s) => (
          <div key={s.id} className="card item-card">
            <div className="item-top">
              <span className="tag">{s.kind === 'freelancer' ? 'Freelancer.com' : 'Google Alert / RSS'}</span>
              {!s.active && <span className="tag muted-tag">Paused</span>}
            </div>
            <h3>{s.name}</h3>
            <p className="small muted ellipsis" title={s.url || s.query}>{s.kind === 'freelancer' ? `Search: ${s.query}` : s.url}</p>
            {offName(s.offering_id) && <p className="small muted">About: {offName(s.offering_id)}</p>}
            <p className="small">
              {s.last_fetched_at ? <>Checked {timeAgo(s.last_fetched_at)} · {s.last_found ?? 0} new</> : <span className="muted">Not checked yet</span>}
            </p>
            {s.last_error && <p className="small danger-text">Problem: {s.last_error}</p>}
            <div className="card-actions">
              <button className="btn ghost sm" onClick={() => test(s)}><FlaskConical size={14} /> Test</button>
              <button className="btn ghost sm" onClick={() => setEditing({ ...s })}><Pencil size={14} /> Edit</button>
              <button className="btn ghost sm danger" onClick={() => remove(s)}><Trash2 size={14} /> Delete</button>
            </div>
          </div>
        ))}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h2 className="card-title"><Info size={16} className="inline-icon" /> Add Google Alerts (free, 2 minutes each)</h2>
        <ol className="steps">
          <li>Open <a className="link" href="https://www.google.com/alerts" target="_blank" rel="noreferrer">google.com/alerts</a> and sign in with your Google account.</li>
          <li>Type one search from the list below, then click <b>Show options</b>.</li>
          <li>Set <b>How often: As-it-happens</b>, <b>Region: India</b> (or any), and <b>Deliver to: RSS feed</b>. Click <b>Create alert</b>.</li>
          <li>Click the orange RSS icon next to the alert, copy the address, and add it here with <b>Add source</b>.</li>
        </ol>
        <div className="ideas">
          {ALERT_IDEAS.map((g) => (
            <div key={g.offering}>
              <b className="small">{g.offering}</b>
              <div className="chips" style={{ marginTop: 6 }}>
                {g.terms.map((t) => <CopyChip key={t} text={t} />)}
              </div>
            </div>
          ))}
        </div>
      </div>

      {editing && (
        <Modal title={editing.id ? 'Edit source' : 'Add source'} onClose={() => setEditing(null)}
          footer={<>
            <button className="btn ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn primary" form="source-form">Save</button>
          </>}>
          <form id="source-form" onSubmit={save}>
            {sourceFields
              .filter((f) => !(f.key === 'url' && editing.kind === 'freelancer') && !(f.key === 'query' && editing.kind !== 'freelancer'))
              .map((f) => (
                <Field key={f.key} field={f} value={editing[f.key]} options={opts[f.key]}
                  onChange={(k, v) => setEditing((p) => ({ ...p, [k]: v }))} />
              ))}
            {error && <div className="error">{error}</div>}
          </form>
        </Modal>
      )}

      {testing && (
        <Modal wide title={`Test: ${testing.src.name}`} onClose={() => setTesting(null)}>
          {testing.loading && <p className="muted">Checking the source…</p>}
          {testing.error && <div className="error">{testing.error}</div>}
          {testing.result && (
            <>
              <p>Found <b>{testing.result.total}</b> items; <b>{testing.result.matching}</b> match your offerings well enough to show.</p>
              <ul className="list">
                {testing.result.preview.map((p) => (
                  <li key={p.url}>
                    <div><a className="link" href={p.url} target="_blank" rel="noreferrer">{p.title}</a><div className="small muted">{p.matched.join(', ') || 'no offering words'}</div></div>
                    <span className={`score ${scoreCls(p.score)}`}>{p.score}%</span>
                  </li>
                ))}
              </ul>
              {testing.result.total === 0 && <p className="small muted">The feed is empty right now. Google Alerts only lists new results after the alert is created.</p>}
            </>
          )}
        </Modal>
      )}
    </>
  );
}

function CopyChip({ text }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className={`chip ${ok ? 'on' : ''}`} title="Copy"
      onClick={async () => { try { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 1200); } catch { /* blocked */ } }}>
      {ok ? 'Copied' : text}
    </button>
  );
}

// ───────────── Page ─────────────
export default function Opportunities() {
  const [tab, setTab] = useState('new');
  const [rows, setRows] = useState([]);
  const [counts, setCounts] = useState({});
  const [offerings, setOfferings] = useState([]);
  const [settings, setSettings] = useState({});
  const [offFilter, setOffFilter] = useState('');
  const [minScore, setMinScore] = useState(0);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [composer, setComposer] = useState(null);
  const [sending, setSending] = useState(false);

  const flash = (t) => { setNotice(t); setTimeout(() => setNotice(''), 5000); };

  const load = async () => {
    if (tab === 'sources') return;
    setLoading(true);
    const { data, error } = await supabase.from('opportunities').select('*').eq('status', tab)
      .order(tab === 'new' ? 'match_score' : 'created_at', { ascending: false }).order('created_at', { ascending: false }).limit(200);
    if (error) setError(error.message.includes('opportunities') ? 'Run supabase/migrations/005_finder_calls.sql in Supabase first.' : error.message);
    setRows(data ?? []);
    const res = await Promise.all(['new', 'contacted', 'dismissed'].map((s) =>
      supabase.from('opportunities').select('id', { count: 'exact', head: true }).eq('status', s)));
    setCounts({ new: res[0].count ?? 0, contacted: res[1].count ?? 0, dismissed: res[2].count ?? 0 });
    setLoading(false);
  };

  useEffect(() => {
    supabase.from('offerings').select('id, name, description, category').order('created_at').then(({ data }) => setOfferings(data ?? []));
    supabase.from('bot_settings').select('*').eq('id', 1).maybeSingle().then(({ data }) => setSettings(data ?? {}));
  }, []);
  useEffect(() => { load(); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const runNow = async () => {
    setRunning(true);
    setError('');
    try {
      const r = await invoke('finder', { action: 'run' });
      const errs = (r.report ?? []).filter((x) => x.error);
      flash(`Checked ${r.report?.length ?? 0} sources: ${r.added} new ${r.added === 1 ? 'opportunity' : 'opportunities'}.${errs.length ? ` ${errs.length} source(s) had a problem — see Sources.` : ''}`);
      if (tab !== 'new') setTab('new'); else load();
    } catch (err) {
      setError(`Could not run the finder: ${err.message}. Is the "finder" function deployed?`);
    } finally {
      setRunning(false);
    }
  };

  const setStatus = async (o, status) => {
    await supabase.from('opportunities').update({ status }).eq('id', o.id);
    load();
  };

  // replied on the platform / by phone → lead in the pipeline
  const markContacted = async (o) => {
    const off = offerings.find((x) => x.id === o.offering_id);
    let leadId = o.lead_id;
    if (!leadId) {
      const { data } = await supabase.from('leads').insert({
        email: o.contact_email, phone: o.contact_phone, offering_id: o.offering_id, interest: off?.name ?? null,
        requirement: o.title, stage: 'new', source: 'finder', score: Math.min(60, Math.round(o.match_score / 2) + 10),
        notes: `Opportunity: ${o.title}\n${o.url}\nContacted outside email`,
      }).select('id').single();
      leadId = data?.id ?? null;
    }
    await supabase.from('opportunities').update({ status: 'contacted', lead_id: leadId }).eq('id', o.id);
    flash('Marked as contacted and added to Leads.');
    load();
  };

  const block = async (o) => {
    if (!confirm(`${o.contact_email} will never be emailed again by this app. Continue?`)) return;
    await supabase.from('do_not_contact').upsert({ email: o.contact_email, reason: `Replied no to: ${o.title}`.slice(0, 300) });
    await supabase.from('opportunities').update({ status: 'dismissed' }).eq('id', o.id);
    flash(`${o.contact_email} added to do-not-contact.`);
    load();
  };

  const openComposer = (o, draft) => setComposer({ opp: o, to: o.contact_email ?? '', subject: draft.subject, body: draft.body, error: '' });

  const send = async (e) => {
    e.preventDefault();
    setSending(true);
    try {
      await invoke('notify', { action: 'send_opportunity_email', opportunity_id: composer.opp.id, to: composer.to, subject: composer.subject, body: composer.body });
      setComposer(null);
      flash(`Email sent to ${composer.to}. The opportunity is now a lead in your pipeline.`);
      load();
    } catch (err) {
      setComposer((c) => ({ ...c, error: err.message }));
    } finally {
      setSending(false);
    }
  };

  const shown = useMemo(() => rows.filter((o) => (!offFilter || o.offering_id === offFilter) && o.match_score >= minScore), [rows, offFilter, minScore]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1><Radar size={22} className="inline-icon" /> Opportunities</h1>
          <p className="muted">Public needs and tenders that match your offerings, found automatically. Review, then contact the good ones in one click.</p>
        </div>
        <button className="btn primary" onClick={runNow} disabled={running}>
          <RefreshCw size={16} className={running ? 'spin' : ''} /> {running ? 'Searching…' : 'Find now'}
        </button>
      </div>

      <div className="otabs">
        {TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>
            {t.label}{counts[t.key] !== undefined ? ` (${counts[t.key]})` : ''}
          </button>
        ))}
      </div>

      {notice && <div className="onotice">{notice}</div>}
      {error && <div className="error">{error}</div>}

      {tab === 'sources' ? <Sources offerings={offerings} /> : (
        <>
          <div className="toolbar">
            <select value={offFilter} onChange={(e) => setOffFilter(e.target.value)}>
              <option value="">All offerings</option>
              {offerings.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
            <select value={minScore} onChange={(e) => setMinScore(Number(e.target.value))}>
              <option value={0}>Any match</option>
              <option value={50}>50%+ match</option>
              <option value={70}>70%+ match</option>
            </select>
          </div>
          {loading ? <p className="muted">Loading…</p> : shown.length === 0 ? (
            <div className="empty">
              {tab === 'new'
                ? <>No new opportunities yet. Add Google Alerts in <button className="link-btn" onClick={() => setTab('sources')}>Sources</button>, then click <b>Find now</b>.</>
                : 'Nothing here.'}
            </div>
          ) : shown.map((o) => (
            <OppCard key={o.id} o={o} settings={settings} offering={offerings.find((x) => x.id === o.offering_id)}
              onWrite={openComposer} onContacted={markContacted} onDismiss={(x) => setStatus(x, 'dismissed')}
              onRestore={(x) => setStatus(x, 'new')} onBlock={block} />
          ))}
        </>
      )}

      {composer && (
        <Modal wide title="Email this opportunity" onClose={() => setComposer(null)}
          footer={<>
            <button className="btn ghost" type="button" onClick={() => setComposer(null)}>Cancel</button>
            <button className="btn primary" form="composer" disabled={sending}><Mail size={16} /> {sending ? 'Sending…' : 'Send email'}</button>
          </>}>
          <form id="composer" onSubmit={send}>
            <p className="small muted" style={{ marginTop: 0 }}>
              About: <a className="link" href={composer.opp.url} target="_blank" rel="noreferrer">{composer.opp.title}</a>
            </p>
            <label className="field">
              <span>To</span>
              <input type="email" required value={composer.to} placeholder="Email from the post or the organisation's website"
                onChange={(e) => setComposer((c) => ({ ...c, to: e.target.value }))} />
              {!composer.opp.contact_email && <small className="muted">No email was published in the post. Open the source to find the right business contact.</small>}
            </label>
            <label className="field">
              <span>Subject</span>
              <input required value={composer.subject} onChange={(e) => setComposer((c) => ({ ...c, subject: e.target.value }))} />
            </label>
            <label className="field">
              <span>Message</span>
              <textarea rows={13} required value={composer.body} onChange={(e) => setComposer((c) => ({ ...c, body: e.target.value }))} />
            </label>
            <p className="small muted">Read it once and make it personal before sending. Sent from your Brevo sender address; replies come to your inbox.</p>
            {composer.error && <div className="error">{composer.error}</div>}
          </form>
        </Modal>
      )}
    </div>
  );
}
