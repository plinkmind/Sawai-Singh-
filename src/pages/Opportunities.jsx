import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Radar, RefreshCw, Mail, ExternalLink, Copy, Check, X, Plus, Pencil, Trash2, FlaskConical, CheckCircle2, Ban,
  Phone, AtSign, Info, Sparkles, Pause, Play, ChevronDown, Plug, Globe, KeyRound, Bot, MessageSquare, Trash, Target,
  CalendarClock, FileText, Eye, BrainCircuit, Bookmark, Building2, Download,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { supabase, timeAgo } from '../lib/supabase';
import Modal from '../components/Modal';
import { Field } from '../components/CrudPage';
import { draftFor, ALERT_IDEAS } from '../finder/drafts';
import { PLATFORMS, API_TEMPLATES, STATE_PORTALS } from '../finder/platforms';
import { EmailStatus } from './FindClients';
import { TABS, tabQuery } from '../finder/opportunityData';
import { gmailComposeUrl } from '../lib/gmail';
import OpportunityExport from '../components/OpportunityExport';

const BOT_BADGE = {
  emailed: { cls: 'bot', text: 'Bot emailed — waiting for reply' },
  sending: { cls: 'bot', text: 'Bot is sending…' },
  talking: { cls: 'bot', text: 'Bot is talking with them' },
  human: { cls: 'warn', text: 'Needs you — open the conversation' },
  lead: { cls: 'lead', text: 'Interested — in Leads' },
  no_email: { cls: 'muted', text: 'No email found — contact them on the source site' },
  unverified: { cls: 'warn', text: 'Email not verified — check it, then use Write email' },
};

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

// "closes in 3 days" (red when 3 days or less)
function Deadline({ iso }) {
  if (!iso) return null;
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);
  const date = new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  if (days < 0) return <span className="tag muted-tag"><CalendarClock size={12} className="inline-icon" /> Closed {date}</span>;
  return (
    <span className={`tag ${days <= 3 ? 'danger-tag' : 'warn-tag'}`} title="Last date to apply">
      <CalendarClock size={12} className="inline-icon" /> {days === 0 ? 'Closes today' : `Closes in ${days} day${days === 1 ? '' : 's'}`} · {date}
    </span>
  );
}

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
function OppCard({ o, offering, onWrite, onContacted, onDismiss, onRestore, onBlock, onNotWaste, settings, selected, onSelect }) {
  const draft = draftFor(o, offering, settings, readName());
  const badge = o.status !== 'waste' ? BOT_BADGE[o.bot_stage] : null;
  return (
    <div className={`card opp ${selected ? 'selected' : ''}`}>
      <div className="opp-top">
        <input type="checkbox" className="opp-check" checked={selected} onChange={() => onSelect(o.id)} aria-label="Select" />
        <span className={`score ${scoreCls(o.match_score)}`} title="How well this matches your offerings">{o.match_score}% match</span>
        {offering && <span className="tag">{offering.name}</span>}
        <span className="small muted">{o.source_name} · {timeAgo(o.published_at || o.created_at)}</span>
        {o.budget && <span className="tag muted-tag">{o.budget}</span>}
        <Deadline iso={o.deadline} />
        {o.kind === 'prospect' && <span className="tag muted-tag" title="Found by Find clients (not a posted requirement)"><Building2 size={12} className="inline-icon" /> Organisation</span>}
        <EmailStatus status={o.email_status} />
        {o.doc_read && <span className="tag muted-tag" title="The tender document (PDF) was read for details"><FileText size={12} className="inline-icon" /> Document read</span>}
        {o.opened_at && <span className="tag on-tag" title={`Opened ${timeAgo(o.opened_at)}`}><Eye size={12} className="inline-icon" /> Email opened</span>}
      </div>
      {badge && (
        <div className={`bot-badge ${badge.cls}`}>
          {badge.cls === 'lead' ? <Target size={13} /> : <Bot size={13} />} {badge.text}
          {o.bot_stage === 'emailed' && o.followups > 0 && <span className="muted"> · {o.followups} follow-up sent</span>}
          {o.bot_last_at && <span className="muted"> · {timeAgo(o.bot_last_at)}</span>}
        </div>
      )}
      {o.status === 'waste' && (
        <div className="bot-badge waste"><Trash size={13} /> Waste: {o.waste_reason || 'not a fit'}</div>
      )}
      <a className="opp-title" href={o.url} target="_blank" rel="noreferrer">{o.title}</a>
      {o.ai_fit && (
        <div className={`ai-line ${o.ai_fit}`}>
          <BrainCircuit size={13} /> AI: {o.ai_fit === 'yes' ? 'good fit' : o.ai_fit === 'maybe' ? 'maybe' : 'not a fit'}{o.ai_reason ? ` — ${o.ai_reason}` : ''}
        </div>
      )}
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
            {o.contact_email && (
              <a className="btn sm" href={gmailComposeUrl({ to: o.contact_email, subject: draft.subject, body: draft.body })}
                target="_blank" rel="noreferrer" title="Open this email in Gmail, ready to send"><Mail size={14} /> Open in Gmail</a>
            )}
            <CopyBtn text={draft.reply} label="Copy reply" />
            <a className="btn sm" href={o.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open source</a>
            <span className="spacer" />
            <button className="btn sm ghost" onClick={() => onContacted(o)} title="You replied on the website or by phone">Mark contacted</button>
            <button className="btn sm ghost danger" onClick={() => onDismiss(o)}><X size={14} /> Not relevant</button>
          </>
        )}
        {o.status === 'contacted' && (
          <>
            {o.conversation_id && <Link className="btn sm primary" to={`/inbox?c=${o.conversation_id}`}><MessageSquare size={14} /> Open conversation</Link>}
            <a className="btn sm" href={o.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open source</a>
            {o.lead_id && <a className="btn sm" href="/leads">Open in Leads</a>}
            <span className="spacer" />
            {o.contact_email && <button className="btn sm ghost danger" onClick={() => onBlock(o)} title="They replied no"><Ban size={14} /> They said no</button>}
          </>
        )}
        {o.status === 'dismissed' && <button className="btn sm ghost" onClick={() => onRestore(o)}>Move back to New</button>}
        {o.status === 'waste' && (
          <>
            {o.conversation_id && <Link className="btn sm" to={`/inbox?c=${o.conversation_id}`}><MessageSquare size={14} /> See conversation</Link>}
            <a className="btn sm" href={o.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open source</a>
            <span className="spacer" />
            <button className="btn sm ghost" onClick={() => onNotWaste(o)} title="You'll handle it yourself">Not waste</button>
          </>
        )}
      </div>
    </div>
  );
}

// ───────────── "Save to PlinkMind" browser button ─────────────
function SaveButtonCard() {
  const ref = useRef(null);
  const origin = window.location.origin;
  const code = `javascript:(()=>{const s=String(getSelection()).slice(0,3000);window.open('${origin}/save?u='+encodeURIComponent(location.href)+'&t='+encodeURIComponent(document.title)+'&s='+encodeURIComponent(s),'pmsave','width=540,height=780')})()`;
  // set the link by hand: React doesn't allow "javascript:" links in JSX
  useEffect(() => { ref.current?.setAttribute('href', code); }, [code]);
  return (
    <div className="card save-card">
      <h2 className="card-title"><Bookmark size={16} className="inline-icon" /> "Save to PlinkMind" button — for LinkedIn, Facebook, Instagram and any site</h2>
      <ol className="small save-steps">
        <li>Show your browser's bookmarks bar (Chrome: <b>Ctrl + Shift + B</b>).</li>
        <li>Drag this button onto the bookmarks bar: <a ref={ref} className="btn sm primary bookmarklet" onClick={(e) => e.preventDefault()} title="Drag me to your bookmarks bar"><Bookmark size={14} /> Save to PlinkMind</a></li>
        <li>While scrolling, when you see a post like "looking for a VR vendor", <b>select its text</b> and click the bookmark. A small window saves it, shows the match % and writes your reply.</li>
      </ol>
      <p className="small muted" style={{ marginBottom: 0 }}>
        You do the scrolling, so your accounts stay safe. On a phone: copy the post, then open <a className="link" href="/save" target="_blank" rel="noreferrer">{origin}/save</a> and paste it.
      </p>
    </div>
  );
}

// ───────────── Sources tab ─────────────
const sourceFields = [
  { key: 'name', label: 'Name', required: true, placeholder: 'e.g. Google Alert · VR lab tender' },
  { key: 'kind', label: 'Type', type: 'select', options: [
    { value: 'webpage', label: 'Website page (watch for new items)' },
    { value: 'rss', label: 'Google Alert / RSS feed' },
    { value: 'freelancer', label: 'Freelancer.com search' },
    { value: 'api', label: 'API (with your API key)' },
  ] },
  { key: 'url', label: 'Address', type: 'url', placeholder: 'https://…' },
  { key: 'follow', label: 'Also read each new item\'s own page (better matching for challenges / tenders)', type: 'checkbox' },
  { key: 'query', label: 'Search words (for Freelancer)', placeholder: 'e.g. 360 virtual tour' },
  { key: 'offering_id', label: 'Usually about this offering (optional)', type: 'select' },
  { key: 'active', label: 'Active — check this source automatically', type: 'checkbox' },
];

// ───────────── API source form ─────────────
function ApiForm({ editing, setEditing }) {
  const api = editing.api ?? {};
  const setApi = (k, v) => setEditing((p) => ({ ...p, api: { ...(p.api ?? {}), [k]: v } }));
  const setMap = (k, v) => setEditing((p) => ({ ...p, api: { ...(p.api ?? {}), map: { ...(p.api?.map ?? {}), [k]: v } } }));
  const [adv, setAdv] = useState(false);
  const tpl = API_TEMPLATES.find((t) => t.id === (api.template ?? 'custom')) ?? API_TEMPLATES[0];

  const useTemplate = (id) => {
    const t = API_TEMPLATES.find((x) => x.id === id);
    setEditing((p) => ({
      ...p,
      name: p.name || t.name,
      url: t.url,
      api: {
        ...(p.api ?? {}), template: id, method: t.method ?? 'GET', body: t.body ?? '', auth: t.auth, auth_name: t.auth_name, every_hours: t.every_hours,
        url_template: t.url_template ?? '', items_path: t.items_path ?? '', map: t.map ?? {}, trust_all: !!t.trust_all,
      },
    }));
  };

  return (
    <div className="api-form">
      <label className="field">
        <span>Platform</span>
        <select value={api.template ?? 'custom'} onChange={(e) => useTemplate(e.target.value)}>
          {API_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <small className="muted">{tpl.hint}</small>
      </label>
      <label className="field">
        <span>API address</span>
        <input value={editing.url ?? ''} placeholder="https://api.example.com/search?q={query}" onChange={(e) => setEditing((p) => ({ ...p, url: e.target.value }))} />
        <small className="muted">Put <code>{'{query}'}</code> where the search words go.</small>
      </label>
      <label className="field">
        <span><KeyRound size={13} className="inline-icon" /> API key</span>
        <input type="password" autoComplete="new-password" value={editing.secret ?? ''}
          placeholder={api.has_key ? '•••••••• key saved — leave empty to keep it' : 'Paste your API key'}
          onChange={(e) => setEditing((p) => ({ ...p, secret: e.target.value }))} />
        <small className="muted">Stored on the server only. It is never shown again in the app.</small>
      </label>
      <label className="field">
        <span>Search words</span>
        <input value={editing.query ?? ''} placeholder="Leave empty to use your offerings — or e.g. VR lab tender, drone survey"
          onChange={(e) => setEditing((p) => ({ ...p, query: e.target.value }))} />
        <small className="muted">Comma = separate searches (up to 5 per check).</small>
      </label>
      <div className="form-grid">
        <label className="field">
          <span>Where the key goes</span>
          <select value={api.auth ?? 'header'} onChange={(e) => setApi('auth', e.target.value)}>
            <option value="header">In a header</option>
            <option value="bearer">Authorization: Bearer</option>
            <option value="query">In the address (?name=key)</option>
            <option value="none">No key needed</option>
          </select>
        </label>
        {['header', 'query'].includes(api.auth ?? 'header') && (
          <label className="field">
            <span>{(api.auth ?? 'header') === 'header' ? 'Header name' : 'Parameter name'}</span>
            <input value={api.auth_name ?? ''} placeholder={(api.auth ?? 'header') === 'header' ? 'X-API-Key' : 'api_key'} onChange={(e) => setApi('auth_name', e.target.value)} />
          </label>
        )}
        <label className="field">
          <span>Check every (hours)</span>
          <input type="number" min={1} max={168} value={api.every_hours ?? 3} onChange={(e) => setApi('every_hours', Number(e.target.value) || 3)} />
        </label>
      </div>

      <label className="check" style={{ margin: '4px 0 10px' }}>
        <input type="checkbox" checked={!!api.trust_all} onChange={(e) => setApi('trust_all', e.target.checked)} />
        <span>Every result is a real enquiry for us — add all of them (no match filter). Use for your own enquiry inboxes like IndiaMART.</span>
      </label>
      <button type="button" className="link-btn" onClick={() => setAdv((v) => !v)}>
        <ChevronDown size={14} className="inline-icon" /> Advanced (found automatically — change only if the test shows wrong fields)
      </button>
      {adv && (
        <div className="form-grid" style={{ marginTop: 10 }}>
          <label className="field"><span>Method</span>
            <select value={api.method ?? 'GET'} onChange={(e) => setApi('method', e.target.value)}><option>GET</option><option>POST</option></select>
          </label>
          <label className="field"><span>List of results is at</span><input value={api.items_path ?? ''} placeholder="e.g. articles or data.items" onChange={(e) => setApi('items_path', e.target.value)} /></label>
          <label className="field"><span>Title field</span><input value={api.map?.title ?? ''} placeholder="auto" onChange={(e) => setMap('title', e.target.value)} /></label>
          <label className="field"><span>Link field</span><input value={api.map?.url ?? ''} placeholder="auto" onChange={(e) => setMap('url', e.target.value)} /></label>
          <label className="field"><span>Description field</span><input value={api.map?.summary ?? ''} placeholder="auto" onChange={(e) => setMap('summary', e.target.value)} /></label>
          <label className="field"><span>Date field</span><input value={api.map?.date ?? ''} placeholder="auto" onChange={(e) => setMap('date', e.target.value)} /></label>
          <label className="field"><span>Budget / value field</span><input value={api.map?.budget ?? ''} placeholder="auto" onChange={(e) => setMap('budget', e.target.value)} /></label>
          <label className="field"><span>Contact email field</span><input value={api.map?.email ?? ''} placeholder="auto" onChange={(e) => setMap('email', e.target.value)} /></label>
          <label className="field"><span>Contact phone field</span><input value={api.map?.phone ?? ''} placeholder="auto" onChange={(e) => setMap('phone', e.target.value)} /></label>
          <label className="field"><span>Link template (if items have no link)</span><input value={api.url_template ?? ''} placeholder="https://site.com/item/{id}" onChange={(e) => setApi('url_template', e.target.value)} /></label>
          {(api.method ?? 'GET') === 'POST' && (
            <label className="field" style={{ gridColumn: '1 / -1' }}><span>POST body (JSON)</span>
              <textarea rows={3} value={api.body ?? ''} placeholder='{"keyword": "{query}"}' onChange={(e) => setApi('body', e.target.value)} />
            </label>
          )}
        </div>
      )}
    </div>
  );
}

function Sources({ offerings }) {
  const [rows, setRows] = useState([]);
  const [editing, setEditing] = useState(null);
  const [testing, setTesting] = useState(null);
  const [error, setError] = useState('');
  const [autoOn, setAutoOn] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');
  const [showOwn, setShowOwn] = useState(false);

  const load = async () => {
    const { data, error } = await supabase.from('opportunity_sources').select('*').order('created_at');
    if (error) setError(error.message);
    setRows(data ?? []);
  };

  // build the automatic searches from Offerings (also happens on every finder run)
  const sync = async (quiet) => {
    setSyncing(true);
    try {
      const r = await invoke('finder', { action: 'sync' });
      if (!quiet) setSyncMsg(`Automatic sources up to date: ${r.total} searches (${r.added} added, ${r.removed} removed).`);
    } catch (err) {
      if (!quiet) setSyncMsg(`Could not update: ${err.message}`);
    } finally {
      setSyncing(false);
      load();
    }
  };

  useEffect(() => {
    (async () => {
      const { data } = await supabase.from('bot_settings').select('auto_sources').eq('id', 1).maybeSingle();
      const on = data?.auto_sources ?? true;
      setAutoOn(on);
      await load();
      // first visit: create the automatic sources right away
      const { count } = await supabase.from('opportunity_sources').select('id', { count: 'exact', head: true }).eq('auto', true);
      if (on && !count) sync(true);
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleAuto = async () => {
    const next = !autoOn;
    setAutoOn(next);
    await supabase.from('bot_settings').update({ auto_sources: next }).eq('id', 1);
    sync();
  };

  // "Add any platform": paste an address, the finder works out how to read it
  const [probe, setProbe] = useState({ url: '', loading: false, result: null, error: '' });
  const [stateCode, setStateCode] = useState('');
  const check = async (e) => {
    e?.preventDefault();
    let url = probe.url.trim();
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    setProbe((p) => ({ ...p, url, loading: true, result: null, error: '' }));
    try {
      const r = await invoke('finder', { action: 'detect', url });
      setProbe((p) => ({ ...p, loading: false, result: r }));
    } catch (err) {
      setProbe((p) => ({ ...p, loading: false, error: err.message }));
    }
  };
  const addDetected = async () => {
    const r = probe.result;
    if (r.kind === 'api') {
      setEditing({ kind: 'api', active: true, name: r.name, url: r.url, api: { template: 'custom', method: 'GET', auth: r.needs_key ? 'header' : 'none', auth_name: 'X-API-Key', every_hours: 3 } });
      return;
    }
    if (rows.some((x) => x.url === r.url)) { setError('This address is already one of your sources.'); return; }
    const { data, error: e } = await supabase.from('opportunity_sources')
      .insert({ name: r.name, kind: r.kind, url: r.url, follow: false, preset: r.kind === 'webpage' ? 'any' : null, active: true }).select().single();
    if (e) return setError(e.message);
    setProbe({ url: '', loading: false, result: null, error: '' });
    await load();
    test(data);
  };
  const connectState = () => {
    const st = STATE_PORTALS.find((x) => x.code === stateCode);
    if (st) connect({ preset: `state-${st.code}`, name: `${st.name} — state tenders`, kind: 'webpage', url: st.url, follow: false });
  };

  const connect = async (p) => {
    if (p.preset === 'any') { setEditing({ kind: 'webpage', active: true, follow: false, name: '' }); return; }
    if (p.preset === 'api') { setEditing({ kind: 'api', active: true, name: '', url: 'https://', api: { template: 'custom', method: 'GET', auth: 'header', auth_name: 'X-API-Key', every_hours: 3 } }); return; }
    const existing = rows.find((r) => r.preset === p.preset);
    if (existing) { test(existing); return; }
    const { data, error } = await supabase.from('opportunity_sources')
      .insert({ name: p.name, kind: p.kind, url: p.url, follow: p.follow, preset: p.preset, active: true }).select().single();
    if (error) return setError(error.message);
    await load();
    test(data);
  };

  const togglePause = async (src) => {
    await supabase.from('opportunity_sources').update({ active: !src.active }).eq('id', src.id);
    load();
  };

  const save = async (e) => {
    e.preventDefault();
    setError('');
    const { id, created_at, last_fetched_at, last_found, last_error, secret, ...f } = editing;
    if (f.kind !== 'freelancer' && !/^https?:\/\//.test(f.url ?? '')) return setError('Paste the address (starts with https://).');
    if (f.kind === 'api' && !/^https:\/\/[^/]+\.[^/]+/.test(f.url ?? '')) return setError('Paste the full API address (starts with https://).');
    if (f.kind === 'freelancer' && !f.query?.trim()) return setError('Add search words.');
    if (f.kind === 'api' && !f.name?.trim()) f.name = API_TEMPLATES.find((t) => t.id === f.api?.template)?.name ?? 'API source';
    if (f.kind === 'api' && !id) f.preset = 'api';
    const res = id
      ? await supabase.from('opportunity_sources').update(f).eq('id', id).select().single()
      : await supabase.from('opportunity_sources').insert(f).select().single();
    if (res.error) return setError(res.error.message);
    if (f.kind === 'api' && secret?.trim()) {
      try { await invoke('finder', { action: 'save_secret', source_id: res.data.id, secret: secret.trim() }); }
      catch (err) { return setError(`Saved, but the key could not be stored: ${err.message}`); }
    }
    setEditing(null);
    await load();
    if (f.kind === 'api') test(res.data);
  };

  const test = async (src) => {
    setTesting({ src, loading: true });
    try {
      const r = await invoke('finder', {
        action: 'test', kind: src.kind, url: src.url, query: src.query, offering_id: src.offering_id, follow: src.follow,
        api: src.api, source_id: src.id, secret: src.secret || undefined,
      });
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
  const autoRows = rows.filter((r) => r.auto);
  const ownRows = rows.filter((r) => !r.auto);
  const connected = new Set(rows.filter((r) => r.preset && r.preset !== 'api' && r.preset !== 'any').map((r) => r.preset));
  const byOffering = offerings
    .map((o) => ({ o, list: autoRows.filter((r) => r.offering_id === o.id) }))
    .filter((g) => g.list.length);

  return (
    <>
      {error && !editing && <div className="error">{error}</div>}

      <SaveButtonCard />

      <div className="card add-any">
        <h2 className="card-title"><Globe size={16} className="inline-icon" /> Add any platform</h2>
        <p className="small muted" style={{ marginTop: -6 }}>
          Paste the address of any page that lists requirements, tenders, projects or news: a portal, a directory, a blog, an RSS feed or an API.
          The app checks how to read it and shows what it finds before you add it.
        </p>
        <form className="add-any-row" onSubmit={check}>
          <input value={probe.url} placeholder="e.g. https://etender.up.nic.in/nicgep/app" onChange={(e) => setProbe((p) => ({ ...p, url: e.target.value }))} />
          <button className="btn primary" disabled={probe.loading || !probe.url.trim()}>
            <FlaskConical size={15} /> {probe.loading ? 'Checking…' : 'Check'}
          </button>
        </form>
        {probe.error && <div className="error" style={{ marginTop: 10 }}>{probe.error}</div>}
        {probe.result && (
          <div className="probe-result">
            {probe.result.error ? <div className="error">{probe.result.error}</div> : (
              <>
                <div>
                  <span className="tag">{probe.result.kind === 'rss' ? 'News feed (RSS)' : probe.result.kind === 'api' ? 'API' : 'Web page list'}</span>{' '}
                  <b>{probe.result.name}</b>
                </div>
                {probe.result.note && <div className="small muted">{probe.result.note}</div>}
                {!probe.result.needs_key && (
                  <div className="small">Found <b>{probe.result.total}</b> items · <b>{probe.result.matching}</b> match your offerings right now.</div>
                )}
                {probe.result.preview?.length > 0 && (
                  <ul className="probe-list">
                    {probe.result.preview.map((i) => <li key={i.url}><span className={`score ${scoreCls(i.score)}`}>{i.score}%</span> {i.title}</li>)}
                  </ul>
                )}
                {!probe.result.preview?.length && probe.result.sample?.length > 0 && (
                  <div className="small muted">Examples: {probe.result.sample.join(' · ')}</div>
                )}
                <div className="row">
                  <button className="btn primary sm" onClick={addDetected}><Plus size={14} /> {probe.result.kind === 'api' ? 'Set up as API' : 'Add this platform'}</button>
                  <span className="small muted">It will be checked every 3 hours with your other sources.</span>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="card-title"><Plug size={16} className="inline-icon" /> Connect a platform</h2>
        <p className="small muted" style={{ marginTop: -6 }}>One click. The finder checks connected platforms every 3 hours and only reads pages the site allows (robots.txt).</p>
        <div className="platforms">
          {PLATFORMS.map((p) => {
            const on = connected.has(p.preset);
            return (
              <div key={p.preset} className={`platform ${on ? 'on' : ''}`}>
                <div className="platform-head">
                  {p.preset === 'any' ? <Globe size={18} /> : <Plug size={18} />}
                  <b>{p.name}</b>
                </div>
                <p className="small muted">{p.blurb}</p>
                <div className="chips">{p.tags.map((t) => <span key={t} className="chip static">{t}</span>)}</div>
                <button className={`btn sm ${on ? '' : 'primary'}`} onClick={() => connect(p)}>
                  {on ? <><CheckCircle2 size={14} /> Connected · Test</> : p.preset === 'any' ? <><Plus size={14} /> Add a page</> : <><Plug size={14} /> Connect</>}
                </button>
              </div>
            );
          })}
          <div className="platform">
            <div className="platform-head"><Plug size={18} /><b>State tender portals</b></div>
            <p className="small muted">Latest tenders from your state's eProcurement portal. Connect as many states as you sell in.</p>
            <select value={stateCode} onChange={(e) => setStateCode(e.target.value)}>
              <option value="">Choose a state…</option>
              {STATE_PORTALS.map((st) => (
                <option key={st.code} value={st.code}>{st.name}{connected.has(`state-${st.code}`) ? ' ✓ connected' : ''}</option>
              ))}
            </select>
            <button className="btn sm primary" onClick={connectState} disabled={!stateCode}>
              {connected.has(`state-${stateCode}`) ? <><CheckCircle2 size={14} /> Connected · Test</> : <><Plug size={14} /> Connect</>}
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            <h2 className="card-title" style={{ margin: 0 }}><Sparkles size={16} className="inline-icon" /> Automatic sources</h2>
            <p className="small muted" style={{ margin: '4px 0 0' }}>
              Built from your Offerings (category + Finder keywords): Bing News and Freelancer.com searches for each offering.
              Updated by itself whenever offerings change. Checked every 3 hours.
            </p>
          </div>
          <div className="row">
            <label className="switch">
              <input type="checkbox" checked={autoOn} onChange={toggleAuto} />
              <span>{autoOn ? 'On' : 'Off'}</span>
            </label>
            <button className="btn sm" onClick={() => sync()} disabled={syncing || !autoOn}>
              <RefreshCw size={14} className={syncing ? 'spin' : ''} /> {syncing ? 'Updating…' : 'Update from Offerings'}
            </button>
          </div>
        </div>
        {syncMsg && <div className="onotice" style={{ marginTop: 12, marginBottom: 0 }}>{syncMsg}</div>}
        {autoOn && byOffering.length === 0 && !syncing && (
          <p className="small muted">No automatic sources yet. Click <b>Update from Offerings</b>. Make sure your offerings are Active and have a category.</p>
        )}
        {byOffering.map(({ o, list }) => (
          <div key={o.id} className="auto-group">
            <div className="auto-head"><b>{o.name}</b><span className="small muted">{list.filter((x) => x.active).length} of {list.length} active</span></div>
            {list.map((s) => (
              <div key={s.id} className={`auto-row ${s.active ? '' : 'paused'}`}>
                <span className="tag muted-tag">{s.kind === 'freelancer' ? 'Freelancer' : 'News'}</span>
                <span className="auto-name ellipsis" title={s.name}>{s.kind === 'freelancer' ? s.query : s.name.split(' · ').slice(2).join(' · ')}</span>
                <span className={`small ${s.last_error ? 'danger-text' : 'muted'}`} title={s.last_error || ''}>
                  {s.last_error ? 'Problem' : s.last_fetched_at ? `${s.last_found ?? 0} new · ${timeAgo(s.last_fetched_at)}` : 'Not checked yet'}
                </span>
                <button className="icon-btn" title="Test" onClick={() => test(s)}><FlaskConical size={14} /></button>
                <button className="icon-btn" title={s.active ? 'Pause' : 'Resume'} onClick={() => togglePause(s)}>{s.active ? <Pause size={14} /> : <Play size={14} />}</button>
              </div>
            ))}
          </div>
        ))}
        <p className="small muted" style={{ marginBottom: 0 }}>
          Want more searches? Add words in <b>Offerings → Finder keywords</b> (e.g. "smart class, atal tinkering") — they become new sources automatically.
        </p>
      </div>

      <div className="row" style={{ justifyContent: 'space-between', margin: '22px 0 12px' }}>
        <h2 className="card-title" style={{ margin: 0 }}>Connected platforms & your own sources</h2>
        <button className="btn primary" onClick={() => setEditing({ kind: 'rss', active: true })}><Plus size={16} /> Add source</button>
      </div>
      {ownRows.length === 0 && <p className="small muted">None yet. Add a Google Alert or any RSS feed if you want to watch something specific.</p>}

      <div className="grid-cards">
        {ownRows.map((s) => (
          <div key={s.id} className="card item-card">
            <div className="item-top">
              <span className="tag">{s.kind === 'api' ? 'API' : s.kind === 'freelancer' ? 'Freelancer.com' : s.kind === 'webpage' ? (s.preset && s.preset !== 'any' ? 'Platform' : 'Website page') : 'Google Alert / RSS'}</span>
              {s.kind === 'api' && <span className={`tag ${s.api?.has_key || s.api?.auth === 'none' ? 'green-tag' : 'warn-tag'}`}>{s.api?.auth === 'none' ? 'No key needed' : s.api?.has_key ? 'Key saved' : 'Key missing'}</span>}
              {s.follow && <span className="tag muted-tag">Reads item pages</span>}
              {!s.active && <span className="tag muted-tag">Paused</span>}
            </div>
            <h3>{s.name}</h3>
            <p className="small muted ellipsis" title={s.url || s.query}>{s.kind === 'freelancer' ? `Search: ${s.query}` : s.kind === 'api' ? `${(s.url ?? '').split('?')[0]}${s.query ? ` · ${s.query}` : ''}` : s.url}</p>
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

      <button className="link-btn" style={{ marginTop: 14 }} onClick={() => setShowOwn((v) => !v)}>
        <ChevronDown size={14} className="inline-icon" /> {showOwn ? 'Hide' : 'How to add'} a Google Alert as your own source
      </button>
      {showOwn && <div className="card" style={{ marginTop: 10 }}>
        <h2 className="card-title"><Info size={16} className="inline-icon" /> Add Google Alerts (free, 2 minutes each)</h2>
        <ol className="steps">
          <li>Open <a className="link" href="https://www.google.com/alerts" target="_blank" rel="noreferrer">google.com/alerts</a> and sign in with your Google account.</li>
          <li>Type one search from the list below, then click <b>Show options</b>.</li>
          <li>Set <b>How often: As-it-happens</b>, <b>Region: India</b> (or any), and <b>Deliver to: RSS feed</b>. Click <b>Create alert</b>.</li>
          <li>Right-click the grey RSS icon next to the alert, <b>Copy link address</b>, and add it here with <b>Add source</b>.</li>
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
      </div>}

      {editing && (
        <Modal wide={editing.kind === 'api'} title={editing.kind === 'api' ? (editing.id ? 'Edit API' : 'Connect an API') : editing.id ? 'Edit source' : 'Add source'} onClose={() => setEditing(null)}
          footer={<>
            <button className="btn ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn primary" form="source-form">Save</button>
          </>}>
          <form id="source-form" onSubmit={save}>
            {sourceFields
              .filter((f) => !(f.key === 'url' && ['freelancer', 'api'].includes(editing.kind)) && !(f.key === 'query' && editing.kind !== 'freelancer')
                && !(f.key === 'follow' && editing.kind !== 'webpage'))
              .map((f) => (
                <Field key={f.key} field={f} value={editing[f.key]} options={opts[f.key]}
                  onChange={(k, v) => setEditing((p) => ({ ...p, [k]: v }))} />
              ))}
            {editing.kind === 'api' && <ApiForm editing={editing} setEditing={setEditing} />}
            {error && <div className="error">{error}</div>}
          </form>
          {editing.kind === 'api' && (
            <button type="button" className="btn sm" style={{ marginTop: 4 }} onClick={() => test({ ...editing, name: editing.name || 'API' })}>
              <FlaskConical size={14} /> Test before saving
            </button>
          )}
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
              {testing.result.detected && (
                <p className="small muted">
                  Read the list at <code>{testing.result.detected.items_path || '(top level)'}</code> ({testing.result.detected.total} results) · title: <code>{testing.result.detected.map.title || '—'}</code> · link: <code>{testing.result.detected.map.url || 'template'}</code> · description: <code>{testing.result.detected.map.summary || '—'}</code> · date: <code>{testing.result.detected.map.date || '—'}</code>
                </p>
              )}
              {testing.result.unmatched?.length > 0 && (
                <p className="small muted">Results came in but none matched your offerings yet, e.g.: {testing.result.unmatched.slice(0, 3).map((t) => `"${t}"`).join(', ')}. Try more specific search words.</p>
              )}
              {testing.result.total === 0 && <p className="small muted">Nothing came back right now. For Google Alerts, new results appear only after the alert is created; for APIs, try other search words.</p>}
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
  const [selected, setSelected] = useState(() => new Set());
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const flash = (t) => { setNotice(t); setTimeout(() => setNotice(''), 5000); };

  const load = async () => {
    if (tab === 'sources') return;
    setLoading(true);
    const { data, error } = await tabQuery(supabase.from('opportunities').select('*'), tab)
      .order(tab === 'new' ? 'match_score' : tab === 'bot' ? 'bot_last_at' : 'created_at', { ascending: false }).order('created_at', { ascending: false }).limit(200);
    if (error) setError(error.message.includes('opportunities') ? 'Run supabase/migrations/005_finder_calls.sql in Supabase first.' : error.message);
    setRows(data ?? []);
    setSelected(new Set());
    const keys = ['new', 'bot', 'contacted', 'waste', 'dismissed'];
    const res = await Promise.all(keys.map((k) => tabQuery(supabase.from('opportunities').select('id', { count: 'exact', head: true }), k)));
    setCounts(Object.fromEntries(keys.map((k, i) => [k, res[i].count ?? 0])));
    setLoading(false);
  };

  useEffect(() => {
    supabase.from('offerings').select('id, name, description, category').order('created_at').then(({ data }) => setOfferings(data ?? []));
    supabase.from('bot_settings').select('*').eq('id', 1).maybeSingle().then(({ data }) => setSettings(data ?? {}));
  }, []);
  useEffect(() => { load(); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  // the bot works in the background: refresh when it changes something
  useEffect(() => {
    let t;
    const ch = supabase.channel('opps')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'opportunities' }, () => { clearTimeout(t); t = setTimeout(load, 1500); })
      .subscribe();
    return () => { clearTimeout(t); supabase.removeChannel(ch); };
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const notWaste = async (o) => {
    await supabase.from('opportunities').update({ status: 'contacted', bot_stage: 'human', waste_reason: null }).eq('id', o.id);
    flash('Moved to Bot talking as "Needs you". The bot will not email them again by itself.');
    load();
  };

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

  const toggle = (id) => setSelected((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // delete = hidden for good; the finder remembers it and never adds it back
  const bulk = async (status) => {
    const ids = [...selected];
    if (!ids.length) return;
    if (status === 'deleted' && !confirm(`Delete ${ids.length} ${ids.length === 1 ? 'opportunity' : 'opportunities'}? They will not come back in future searches.`)) return;
    setDeleting(true);
    setError('');
    for (let i = 0; i < ids.length; i += 100) {
      const { error: e } = await supabase.from('opportunities').update({ status }).in('id', ids.slice(i, i + 100));
      if (e) {
        setError(e.message.includes('check') ? 'Run supabase/migrations/012_delete_opportunities.sql in Supabase first.' : e.message);
        setDeleting(false);
        return;
      }
    }
    setDeleting(false);
    flash(status === 'deleted' ? `Deleted ${ids.length}.` : `Moved ${ids.length} to Not relevant.`);
    load();
  };

  const shown = useMemo(() => rows.filter((o) => (!offFilter || o.offering_id === offFilter) && o.match_score >= minScore), [rows, offFilter, minScore]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1><Radar size={22} className="inline-icon" /> Opportunities</h1>
          <p className="muted">Public needs and tenders that match your offerings, found automatically. Review, then contact the good ones in one click.</p>
        </div>
        <div className="row">
          <button className="btn ghost" onClick={() => setExporting(true)} title="Download opportunities with email, phone and Gmail links">
            <Download size={16} /> Download CSV
          </button>
          <button className="btn primary" onClick={runNow} disabled={running}>
            <RefreshCw size={16} className={running ? 'spin' : ''} /> {running ? 'Searching…' : 'Find now'}
          </button>
        </div>
      </div>

      <div className={`ap-bar ${settings.autopilot_on ? 'on' : ''}`}>
        <Bot size={18} />
        {settings.autopilot_on ? (
          <span>
            <b>Autopilot is ON.</b> The bot emails new matches of {settings.autopilot_min_score ?? 50}%+ that have an email, answers replies and books calls.
            {settings.autopilot_test_email && <> <span className="tag warn-tag">Test mode → {settings.autopilot_test_email}</span></>}
          </span>
        ) : (
          <span><b>Autopilot is OFF.</b> Turn it on and the bot contacts strong matches, talks with them and books calls by itself.</span>
        )}
        <Link className="btn sm" to="/knowledge#autopilot">{settings.autopilot_on ? 'Settings' : 'Set up Autopilot'}</Link>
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
            {shown.length > 0 && (
              <label className="check select-all">
                <input type="checkbox" checked={shown.length > 0 && shown.every((o) => selected.has(o.id))}
                  onChange={(e) => setSelected(e.target.checked ? new Set(shown.map((o) => o.id)) : new Set())} />
                <span>Select all ({shown.length})</span>
              </label>
            )}
          </div>
          {selected.size > 0 && (
            <div className="bulk-bar">
              <b>{selected.size} selected</b>
              <button className="btn sm" onClick={() => setExporting(true)}><Download size={14} /> Download CSV</button>
              <button className="btn sm danger" onClick={() => bulk('deleted')} disabled={deleting}><Trash2 size={14} /> {deleting ? 'Deleting…' : 'Delete'}</button>
              {tab === 'new' && <button className="btn sm" onClick={() => bulk('dismissed')} disabled={deleting}><X size={14} /> Not relevant</button>}
              <button className="btn sm ghost" onClick={() => setSelected(new Set())}>Clear</button>
            </div>
          )}
          {loading ? <p className="muted">Loading…</p> : shown.length === 0 ? (
            <div className="empty">
              {tab === 'new'
                ? <>No new opportunities yet. Add Google Alerts in <button className="link-btn" onClick={() => setTab('sources')}>Sources</button>, then click <b>Find now</b>.</>
                : tab === 'bot' ? 'The bot is not talking with anyone right now. Turn on Autopilot in Bot knowledge.'
                : tab === 'waste' ? 'Nothing in Waste. People who say no, or never reply, land here.'
                : 'Nothing here.'}
            </div>
          ) : shown.map((o) => (
            <OppCard key={o.id} o={o} settings={settings} offering={offerings.find((x) => x.id === o.offering_id)}
              onWrite={openComposer} onContacted={markContacted} onDismiss={(x) => setStatus(x, 'dismissed')}
              onRestore={(x) => setStatus(x, 'new')} onBlock={block} onNotWaste={notWaste}
              selected={selected.has(o.id)} onSelect={toggle} />
          ))}
        </>
      )}

      {exporting && (
        <OpportunityExport
          tab={tab === 'sources' ? 'new' : tab}
          offeringId={tab === 'sources' ? '' : offFilter}
          offeringName={tab === 'sources' ? '' : offerings.find((x) => x.id === offFilter)?.name}
          minScore={tab === 'sources' ? 0 : minScore}
          selectedIds={[...selected]}
          shownCount={tab === 'sources' ? counts.new ?? 0 : shown.length}
          context={{ offerings, settings, yourName: readName() }}
          onClose={() => setExporting(false)}
          onDone={(n) => { setExporting(false); flash(`Downloaded ${n} ${n === 1 ? 'opportunity' : 'opportunities'} as CSV.`); }}
        />
      )}

      {composer && (
        <Modal wide title="Email this opportunity" onClose={() => setComposer(null)}
          footer={<>
            <button className="btn ghost" type="button" onClick={() => setComposer(null)}>Cancel</button>
            {composer.to && (
              <a className="btn" href={gmailComposeUrl({ to: composer.to, subject: composer.subject, body: composer.body })}
                target="_blank" rel="noreferrer" title="Send it yourself from Gmail instead (the app will not log it)">
                <Mail size={16} /> Open in Gmail
              </a>
            )}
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
