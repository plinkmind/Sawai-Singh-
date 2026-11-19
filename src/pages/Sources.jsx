// Discovery sources: everything the Opportunity Finder reads, in three plain parts.
//
//   1. Automatic searches — built from your offerings and target market. One switch.
//   2. Direct sources     — the catalogue (src/finder/catalog.js): tender portals, enquiry
//                           inboxes, news and communities. One switch per source.
//   3. Your own sources   — paste any address; the app works out how to read it.
//
// To add a source to the catalogue, edit src/finder/catalog.js only.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  RefreshCw, Plus, Pencil, Trash2, FlaskConical, CheckCircle2, Sparkles, Pause, Play, ChevronDown, Plug, Globe, KeyRound,
  Bookmark, Rss, AlertTriangle,
} from 'lucide-react';
import { supabase, timeAgo } from '../lib/supabase';
import Modal from '../components/Modal';
import { Field } from '../components/CrudPage';
import { invokeFn as invoke } from '../components/AutopilotSettings';
import { alertIdeas } from '../finder/drafts';
import { API_TEMPLATES } from '../finder/platforms';
import { CATALOG, GROUPS, savedFor, sourceRow, ownSources, needOf } from '../finder/catalog';
import { SecretField } from '../components/ChannelsSettings';
import { plainError, groupProblems } from '../finder/errors';

// a source's problem in plain words; the technical text is on hover
const Problem = ({ error }) => {
  const e = plainError(error);
  return e ? <span className="small danger-text src-problem" title={e.raw}>{e.say}</span> : null;
};

const scoreCls = (s) => (s >= 70 ? 'hot' : s >= 50 ? 'warm' : '');
const HOUR = 3600000;

const kindLabel = (s) => (s.kind === 'api' ? 'API' : s.kind === 'freelancer' ? 'Freelancer' : s.kind === 'websearch' ? 'Web search' : s.kind === 'rss' ? (s.auto ? 'News' : 'RSS / Alert')
  : s.preset && s.preset !== 'any' ? 'Platform' : 'Website');

function SourceState({ s }) {
  if (!s.active) return <span className="src-state paused"><Pause size={12} /> Paused</span>;
  if (s.last_error) return <span className="src-state bad" title={plainError(s.last_error)?.say}><AlertTriangle size={12} /> Problem</span>;
  if (!s.last_fetched_at) return <span className="src-state">Not checked yet</span>;
  return <span className="src-state ok"><CheckCircle2 size={12} /> {s.last_found ?? 0} new · {timeAgo(s.last_fetched_at)}</span>;
}

function SectionHead({ n, id, title, text, children }) {
  return (
    <div className="src-section-head" id={id}>
      <span className="step-num">{n}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <h2 className="card-title" style={{ margin: 0 }}>{title}</h2>
        {text && <p className="small muted" style={{ margin: '2px 0 0' }}>{text}</p>}
      </div>
      {children}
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
    <div className="save-card">
      <ol className="small save-steps">
        <li>Show your browser's bookmarks bar (Chrome: <b>Ctrl + Shift + B</b>).</li>
        <li>Drag this button onto the bookmarks bar: <a ref={ref} className="btn sm primary bookmarklet" onClick={(e) => e.preventDefault()} title="Drag me to your bookmarks bar"><Bookmark size={14} /> Save to PlinkMind</a></li>
        <li>While scrolling, when you see a post like "looking for a vendor for …", <b>select its text</b> and click the bookmark. A small window saves it, shows the match % and writes your reply.</li>
      </ol>
      <p className="small muted" style={{ marginBottom: 0 }}>
        You do the scrolling, so your accounts stay safe. On a phone: copy the post, then open <a className="link" href="/save" target="_blank" rel="noreferrer">{origin}/save</a> and paste it.
      </p>
    </div>
  );
}

// ───────────── Sources tab ─────────────
const sourceFields = [
  { key: 'name', label: 'Name', required: true, placeholder: 'e.g. Google Alert · solar tender' },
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
        <input value={editing.query ?? ''} placeholder="Leave empty to use your offerings — or e.g. solar tender, CCTV installation"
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
  const [keyFor, setKeyFor] = useState(null); // the catalogue row asking for its key: { id, value }
  const [busyId, setBusyId] = useState('');
  const [find, setFind] = useState('');
  const [filter, setFilter] = useState('all'); // all | on | free | key
  const [showAuto, setShowAuto] = useState(false);
  const [adding, setAdding] = useState(false); // the "Add your own source" window
  const [hasSecret, setHasSecret] = useState({});
  const loadSettings = () => supabase.from('bot_settings').select('has_secret').eq('id', 1).maybeSingle().then(({ data }) => setHasSecret(data?.has_secret ?? {}));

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
      if (!quiet) setSyncMsg(`Automatic searches rebuilt: ${r.total} in total (${r.added} added, ${r.removed} removed).`);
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
      loadSettings();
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
  // ── catalogue rows: one switch each ──
  const turnOn = async (entry, secret, extra) => {
    setError('');
    setBusyId(entry.id);
    try {
      let row = savedFor(entry, rows);
      if (!row) {
        const { data, error: e } = await supabase.from('opportunity_sources').insert(sourceRow(entry, extra)).select().single();
        if (e) throw new Error(e.message);
        row = data;
      } else if (!row.active) {
        // account details typed again (e.g. the first try failed): the address is rebuilt with them
        const patch = { active: true, last_error: null, ...(extra && entry.key?.extra ? { url: sourceRow(entry, extra).url } : {}) };
        const { error: e } = await supabase.from('opportunity_sources').update(patch).eq('id', row.id);
        if (e) throw new Error(e.message);
      }
      if (secret) await invoke('finder', { action: 'save_secret', source_id: row.id, secret });
      setKeyFor(null);
    } catch (err) {
      setError(`${entry.name}: ${err.message}`);
    } finally {
      setBusyId('');
      load();
    }
  };
  const toggleEntry = async (entry) => {
    const row = savedFor(entry, rows);
    if (row?.active) {
      // switched off, not deleted: what it already found stays, and it remembers what it has seen
      setBusyId(entry.id);
      await supabase.from('opportunity_sources').update({ active: false }).eq('id', row.id);
      setBusyId('');
      return load();
    }
    if (entry.key && !row?.api?.has_key) return setKeyFor({ id: entry.id, value: '', extra: {} });
    return turnOn(entry);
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
  const ownRows = ownSources(rows);
  const byOffering = offerings
    .map((o) => ({ o, list: autoRows.filter((r) => r.offering_id === o.id) }))
    .filter((g) => g.list.length);

  const problems = rows.filter((r) => r.active && r.last_error);
  const recent = rows.filter((r) => r.last_fetched_at && Date.now() - new Date(r.last_fetched_at).getTime() < 4 * HOUR);
  const lastCheck = rows.map((r) => r.last_fetched_at).filter(Boolean).sort().pop();

  const NEED = { free: { cls: 'green-tag', text: 'Free, no key' }, key: { cls: 'warn-tag', text: 'Needs your key' }, account: { cls: 'blue-tag', text: 'Needs your seller account' } };
  const term = find.trim().toLowerCase();
  const visible = ({ e, row }) => (!term || `${e.name} ${e.about}`.toLowerCase().includes(term))
    && (filter === 'all' || (filter === 'on' && !!row?.active) || (filter === 'free' && !e.key) || (filter === 'key' && !!e.key));
  const direct = CATALOG.map((e) => ({ e, row: savedFor(e, rows) }));
  const shownDirect = direct.filter(visible);
  const shownOwn = ownRows.filter((s) => (!term || `${s.name} ${s.url ?? ''}`.toLowerCase().includes(term)) && (filter === 'all' || (filter === 'on' && s.active) || (filter === 'key' && s.kind === 'api') || (filter === 'free' && s.kind !== 'api')));
  const autoFound = (list) => list.reduce((n, s) => n + (s.last_found ?? 0), 0);

  // one catalogue card (a plain function, not a component, so typing a key doesn't lose focus)
  const directCard = ({ e, row }) => {
    const active = !!row?.active;
    const asking = keyFor?.id === e.id;
    const need = NEED[needOf(e)];
    const ready = asking && keyFor.value.trim() && (e.key.extra ?? []).every((f) => String(keyFor.extra?.[f.name] ?? '').trim());
    return (
      <article key={e.id} className={`src-card ${active ? 'on' : ''}`}>
        <div className="src-card-head">
          <h3>{e.name}</h3>
          <label className="switch" title={active ? 'Turn off' : 'Turn on'}>
            <input type="checkbox" checked={active} disabled={busyId === e.id} onChange={() => toggleEntry(e)} aria-label={e.name} />
          </label>
        </div>
        <p className="small muted">{e.about}</p>
        {asking && (
          <form className="src-key" onSubmit={(ev) => { ev.preventDefault(); turnOn(e, keyFor.value.trim(), keyFor.extra); }}>
            {(e.key.extra ?? []).map((f) => (
              <label key={f.name} className="field"><span>{f.label}</span>
                <input value={keyFor.extra?.[f.name] ?? ''} onChange={(ev) => setKeyFor((k) => ({ ...k, extra: { ...(k.extra ?? {}), [f.name]: ev.target.value } }))} />
              </label>
            ))}
            <label className="field">
              <span><KeyRound size={13} className="inline-icon" /> {e.key.label}</span>
              <input type="password" autoComplete="new-password" value={keyFor.value} placeholder="Paste the key" onChange={(ev) => setKeyFor((k) => ({ ...k, value: ev.target.value }))} />
              <small className="muted">{e.key.help} Stored on the server only; never shown again.</small>
            </label>
            <div className="row">
              <button className="btn primary sm" disabled={!ready || busyId === e.id}>Save and turn on</button>
              <button type="button" className="btn ghost sm" onClick={() => setKeyFor(null)}>Cancel</button>
            </div>
          </form>
        )}
        {active && <Problem error={row.last_error} />}
        <div className="src-card-foot">
          <span className={`tag ${need.cls}`}>{need.text}</span>
          {e.isNew && !row?.last_fetched_at && <span className="tag muted-tag" title="Added recently. Turn it on and press Test to see what it reads.">New</span>}
          {active && !row.last_error && <SourceState s={row} />}
          <span className="spacer" />
          {row && <button className="icon-btn" title="Test: see what it finds right now" aria-label={`Test ${e.name}`} onClick={() => test(row)}><FlaskConical size={15} /></button>}
        </div>
      </article>
    );
  };

  return (
    <>
      {error && !editing && <div className="error">{error}</div>}

      {/* Automatic searches: one switch */}
      <section className="card auto-banner" id="auto">
        <div className="auto-banner-main">
          <h2 className="card-title" style={{ margin: 0 }}><Sparkles size={16} className="inline-icon" /> Automatic searches</h2>
          <p className="small muted" style={{ margin: '4px 0 0' }}>Built from what you sell: tenders, RFPs, requests for quotation and “looking for…” posts for every offering, in your target market. Nothing to set up.</p>
        </div>
        {autoOn && <button className="link-btn" onClick={() => setShowAuto((v) => !v)} aria-expanded={showAuto}>{showAuto ? 'Hide the searches' : `See the searches (${autoRows.length})`}</button>}
        <label className="switch">
          <input type="checkbox" checked={autoOn} onChange={toggleAuto} aria-label="Automatic searches" />
          <span>{autoOn ? 'On' : 'Off'}</span>
        </label>
        {autoOn && showAuto && (
          <div className="auto-detail">
            {syncMsg && <div className="onotice">{syncMsg}</div>}
            {byOffering.length === 0 && !syncing && (
              <p className="small muted">No searches yet. Add what you sell in <Link className="link" to="/settings">Business profile</Link>, then press Rebuild.</p>
            )}
            <div className="src-list">
              {byOffering.map(({ o, list }) => (
                <details key={o.id} className="src-fold">
                  <summary className="src-row">
                    <div className="src-main"><b>{o.name}</b><span className="small muted">{list.filter((x) => x.active).length} searches · {autoFound(list)} new on the last check</span></div>
                    {list.some((x) => x.active && x.last_error) && <span className="src-state bad"><AlertTriangle size={12} /> {list.filter((x) => x.active && x.last_error).length} with a problem</span>}
                    <ChevronDown size={16} className="fold-arrow" />
                  </summary>
                  {list.map((s) => (
                    <div key={s.id} className={`auto-row ${s.active ? '' : 'paused'}`}>
                      <span className="tag muted-tag">{kindLabel(s)}</span>
                      <span className="auto-name ellipsis" title={s.name}>{s.query || s.name.split(' · ').slice(2).join(' · ') || s.name}</span>
                      <SourceState s={s} />
                      <button className="icon-btn" title="See what it finds right now" onClick={() => test(s)}><FlaskConical size={14} /></button>
                      <button className="icon-btn" title={s.active ? 'Pause' : 'Resume'} onClick={() => togglePause(s)}>{s.active ? <Pause size={14} /> : <Play size={14} />}</button>
                    </div>
                  ))}
                </details>
              ))}
            </div>
            <div className="src-foot">
              <div style={{ flex: 1, minWidth: 260 }}>
                <SecretField name="serper_key" label="Also search the open web (optional Serper key)" has={hasSecret.serper_key} placeholder="Free key from serper.dev, no card" onSaved={() => { loadSettings(); sync(); }} />
              </div>
              <button className="btn sm" onClick={() => sync()} disabled={syncing}><RefreshCw size={14} className={syncing ? 'spin' : ''} /> {syncing ? 'Rebuilding…' : 'Rebuild'}</button>
            </div>
          </div>
        )}
      </section>

      {/* find, filter, add */}
      <div className="src-tools">
        <label className="field src-find"><span>Find a source</span>
          <input type="search" value={find} placeholder="Search by name, e.g. tender, IndiaMART" onChange={(e) => setFind(e.target.value)} />
        </label>
        <div className="src-filters" role="group" aria-label="Show">
          {[['all', 'All'], ['on', `Turned on (${rows.filter((r) => r.active && !r.auto).length})`], ['free', 'Free'], ['key', 'Needs a key']].map(([k, label]) => (
            <button key={k} type="button" className={`chip ${filter === k ? 'on' : ''}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}</button>
          ))}
        </div>
        <button className="btn" onClick={() => { setProbe({ url: '', loading: false, result: null, error: '' }); setAdding(true); }}><Plus size={15} /> Add your own source</button>
        <button className="btn primary" onClick={() => setEditing({ kind: 'api', active: true, name: '', url: 'https://', api: { template: 'custom', method: 'GET', auth: 'header', auth_name: 'X-API-Key', every_hours: 3 } })}><KeyRound size={15} /> Add a platform with API key</button>
      </div>
      {problems.length > 0 && (
        <details className="src-problems">
          <summary><AlertTriangle size={15} /> {problems.length} of {rows.filter((r) => r.active).length} sources could not be read on the last check <span className="link small">Why?</span></summary>
          <ul>
            {groupProblems(problems).map((g) => (
              <li key={g.say}>
                <b>{g.sources.length} × {g.say}</b>
                <span className="small muted">{g.who === 'site' ? 'Nothing to fix on your side: these are tried again, less often while they keep failing. Turn off the ones you don’t need.' : g.who === 'key' ? 'Fix: check the key or the plan of that platform.' : 'Fix: open the source and correct it, or press Test.'}</span>
                <span className="small muted">{g.sources.slice(0, 4).map((n) => n.replace(/^Auto · /, '')).join(' · ')}{g.sources.length > 4 ? ` · and ${g.sources.length - 4} more` : ''}</span>
                <code className="small">{g.raw.slice(0, 220)}</code>
              </li>
            ))}
          </ul>
        </details>
      )}

      {GROUPS.map((g) => {
        const list = shownDirect.filter((x) => x.e.group === g.id);
        if (!list.length) return null;
        return (
          <section key={g.id} className="src-group">
            <div className="src-group-head"><h2>{g.name}</h2><span className="small muted">{g.about}</span></div>
            {g.id === 'states' ? (
              <div className="card state-card">
                <div className="chips state-chips">
                  {list.map(({ e, row }) => (
                    <button key={e.id} type="button" className={`chip ${row?.active ? 'on' : ''}`} disabled={busyId === e.id} aria-pressed={!!row?.active}
                      title={row?.active ? (row.last_error ? `Problem: ${row.last_error}` : 'On — click to turn off') : 'Click to turn on'} onClick={() => toggleEntry(e)}>
                      {row?.active && (row.last_error ? <AlertTriangle size={12} className="inline-icon" /> : <CheckCircle2 size={12} className="inline-icon" />)} {e.name}
                    </button>
                  ))}
                </div>
              </div>
            ) : <div className="src-grid">{list.map(directCard)}</div>}
          </section>
        );
      })}

      {shownOwn.length > 0 && (
        <section className="src-group" id="yours">
          <div className="src-group-head"><h2>Added by you</h2><span className="small muted">Your own pages, feeds and platforms.</span></div>
          <div className="src-grid">
            {shownOwn.map((s) => (
              <article key={s.id} className={`src-card ${s.active ? 'on' : ''}`}>
                <div className="src-card-head">
                  <h3>{s.name}</h3>
                  <label className="switch" title={s.active ? 'Turn off' : 'Turn on'}><input type="checkbox" checked={s.active} onChange={() => togglePause(s)} aria-label={s.name} /></label>
                </div>
                <p className="small muted ellipsis" title={s.url || s.query}>
                  {s.kind === 'freelancer' ? `Search: ${s.query}` : s.kind === 'api' ? `${(s.url ?? '').split('?')[0]}${s.query ? ` · ${s.query}` : ''}` : s.url}
                  {offName(s.offering_id) ? ` · ${offName(s.offering_id)}` : ''}
                </p>
                {s.active && <Problem error={s.last_error} />}
                <div className="src-card-foot">
                  <span className="tag muted-tag">{kindLabel(s)}</span>
                  {s.kind === 'api' && !(s.api?.has_key || s.api?.auth === 'none') && <span className="tag warn-tag">Key missing</span>}
                  {s.active && !s.last_error && <SourceState s={s} />}
                  <span className="spacer" />
                  <button className="icon-btn" title="Test: see what it finds right now" aria-label={`Test ${s.name}`} onClick={() => test(s)}><FlaskConical size={15} /></button>
                  <button className="icon-btn" title="Edit" aria-label={`Edit ${s.name}`} onClick={() => setEditing({ ...s })}><Pencil size={15} /></button>
                  <button className="icon-btn danger-text" title="Delete" aria-label={`Delete ${s.name}`} onClick={() => remove(s)}><Trash2 size={15} /></button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      {shownDirect.length === 0 && shownOwn.length === 0 && <p className="muted">No source matches. Clear the search, or add your own.</p>}

      <details className="src-more" id="save">
        <summary><ChevronDown size={14} className="fold-arrow" /> Save a post yourself (LinkedIn, Facebook, any site)</summary>
        <div className="card"><SaveButtonCard /></div>
      </details>

      {adding && (
        <Modal wide title="Add your own source" onClose={() => setAdding(false)}>
          <p className="small muted" style={{ marginTop: 0 }}>Paste any page that lists tenders, requirements or projects, or an RSS feed. The app works out how to read it and shows what it finds before anything is saved.</p>
          <form className="add-any-row" onSubmit={check}>
            <input autoFocus value={probe.url} placeholder="Paste an address, e.g. a tender page, a directory, an RSS feed" aria-label="Address of a source" onChange={(e) => setProbe((p) => ({ ...p, url: e.target.value }))} />
            <button className="btn primary" disabled={probe.loading || !probe.url.trim()}><FlaskConical size={15} /> {probe.loading ? 'Checking…' : 'Check'}</button>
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
                  {!probe.result.needs_key && <div className="small">Found <b>{probe.result.total}</b> items · <b>{probe.result.matching}</b> match your offerings right now.</div>}
                  {probe.result.preview?.length > 0 && (
                    <ul className="probe-list">{probe.result.preview.map((i) => <li key={i.url}><span className={`score ${scoreCls(i.score)}`}>{i.score}%</span> {i.title}</li>)}</ul>
                  )}
                  {!probe.result.preview?.length && probe.result.sample?.length > 0 && <div className="small muted">Examples: {probe.result.sample.join(' · ')}</div>}
                  <div className="row"><button className="btn primary sm" onClick={() => { setAdding(false); addDetected(); }}><Plus size={14} /> {probe.result.kind === 'api' ? 'Set up as a platform with API key' : 'Add this source'}</button></div>
                </>
              )}
            </div>
          )}
          <details className="src-more">
            <summary><ChevronDown size={14} className="fold-arrow" /> Use a Google Alert (free, 2 minutes)</summary>
            <ol className="steps">
              <li>Open <a className="link" href="https://www.google.com/alerts" target="_blank" rel="noreferrer">google.com/alerts</a> and sign in.</li>
              <li>Type one search from the list below, then click <b>Show options</b>.</li>
              <li>Set <b>How often: As-it-happens</b> and <b>Deliver to: RSS feed</b>. Click <b>Create alert</b>.</li>
              <li>Right-click the RSS icon next to the alert, <b>Copy link address</b>, and paste it above.</li>
            </ol>
            <div className="ideas">
              {alertIdeas(offerings).length === 0 && <p className="small muted">Add your offerings (Settings → Business profile) to get ready-made alert searches here.</p>}
              {alertIdeas(offerings).map((g) => (
                <div key={g.offering}><b className="small">{g.offering}</b><div className="chips" style={{ marginTop: 6 }}>{g.terms.map((t) => <CopyChip key={t} text={t} />)}</div></div>
              ))}
            </div>
          </details>
        </Modal>
      )}

      {editing && (
        <Modal wide={editing.kind === 'api'} title={editing.kind === 'api' ? (editing.id ? 'Edit platform' : 'Add a platform with your API key') : editing.id ? 'Edit source' : 'Add source'} onClose={() => setEditing(null)}
          footer={<>
            <button className="btn ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn primary" form="source-form">{editing.id ? 'Save' : 'Save and turn on'}</button>
          </>}>
          <form id="source-form" onSubmit={save}>
            {sourceFields
              .filter((f) => !(f.key === 'url' && ['freelancer', 'api'].includes(editing.kind)) && !(f.key === 'query' && editing.kind !== 'freelancer')
                && !(f.key === 'follow' && editing.kind !== 'webpage')
                // a platform with an API key: only its name here; the rest is in the form below
                && !(editing.kind === 'api' && f.key !== 'name'))
              .map((f) => (editing.kind === 'api' && f.key === 'name' ? { ...f, required: false, placeholder: 'What to call it in your list (optional)' } : f))
              .map((f) => (
                <Field key={f.key} field={f} value={editing[f.key]} options={opts[f.key]}
                  onChange={(k, v) => setEditing((p) => ({ ...p, [k]: v }))} />
              ))}
            {editing.kind === 'api' && <ApiForm editing={editing} setEditing={setEditing} />}
            {error && <div className="error">{error}</div>}
          </form>
          {editing.kind === 'api' && (
            <button type="button" className="btn sm" style={{ marginTop: 4 }} onClick={() => test({ ...editing, name: editing.name || 'API' })}>
              <FlaskConical size={14} /> Test first: see what it returns before saving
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
export default function SourcesPage() {
  const [offerings, setOfferings] = useState([]);
  useEffect(() => {
    supabase.from('offerings').select('id, name, description, category').order('created_at').then(({ data }) => setOfferings(data ?? []));
  }, []);
  return <div className="page auto-tab"><Sources offerings={offerings} /></div>;
}
