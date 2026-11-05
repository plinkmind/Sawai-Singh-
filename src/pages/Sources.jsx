// Sources: everything the Opportunity Finder reads, in one place.
//
//   1. Automatic        — built from your Offerings (news + tenders), no setup
//   2. Platforms        — ready-made connectors: iDEX, GeM, state tender portals…
//   3. Your sources     — every source with its status: working, problem, paused
//   4. Add your own     — any website, RSS / Google Alert, or an API with your key
//   5. Save button      — for LinkedIn, Facebook, Instagram: you browse, one click saves the post
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  RefreshCw, Plus, Pencil, Trash2, FlaskConical, CheckCircle2, Info, Sparkles, Pause, Play, ChevronDown, Plug, Globe, KeyRound,
  Bookmark, Rss, AlertTriangle, Building2, ShieldCheck,
} from 'lucide-react';
import { supabase, timeAgo } from '../lib/supabase';
import Modal from '../components/Modal';
import { Field } from '../components/CrudPage';
import { invokeFn as invoke } from '../components/AutopilotSettings';
import { ALERT_IDEAS } from '../finder/drafts';
import { PLATFORMS, API_TEMPLATES, STATE_PORTALS } from '../finder/platforms';

const scoreCls = (s) => (s >= 70 ? 'hot' : s >= 50 ? 'warm' : '');
const HOUR = 3600000;

const kindLabel = (s) => (s.kind === 'api' ? 'API' : s.kind === 'freelancer' ? 'Freelancer' : s.kind === 'rss' ? (s.auto ? 'News' : 'RSS / Alert')
  : s.preset && s.preset !== 'any' ? 'Platform' : 'Website');

function SourceState({ s, requireContact }) {
  if (!s.active) return <span className="src-state paused"><Pause size={12} /> Paused</span>;
  if (requireContact && s.kind === 'freelancer') return <span className="src-state paused" title="Freelancer.com never shows the client's email or phone, so it's skipped while 'only keep results with a contact' is on">Skipped · no contacts</span>;
  if (s.last_error) return <span className="src-state bad" title={s.last_error}><AlertTriangle size={12} /> Problem</span>;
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

function Sources({ offerings, requireContact }) {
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

  const problems = rows.filter((r) => r.active && r.last_error && !(requireContact && r.kind === 'freelancer'));
  const recent = rows.filter((r) => r.last_fetched_at && Date.now() - new Date(r.last_fetched_at).getTime() < 4 * HOUR);
  const lastCheck = rows.map((r) => r.last_fetched_at).filter(Boolean).sort().pop();

  return (
    <>
      {error && !editing && <div className="error">{error}</div>}

      <div className="src-stats">
        <div className="src-stat"><b>{rows.filter((r) => r.active).length}</b><span>active sources</span></div>
        <div className="src-stat"><b>{recent.length}</b><span>checked in the last 4 h</span></div>
        <div className={`src-stat ${problems.length ? 'bad' : ''}`}><b>{problems.length}</b><span>with a problem</span></div>
        <div className="src-stat"><b>{lastCheck ? timeAgo(lastCheck) : '—'}</b><span>last automatic check</span></div>
      </div>

      <nav className="section-nav">
        <a href="#auto">1 · Automatic</a><a href="#platforms">2 · Platforms</a><a href="#yours">3 · Your sources</a>
        <a href="#add">4 · Add your own</a><a href="#save">5 · Save button</a>
      </nav>

      <div className="card rule-card">
        <ShieldCheck size={18} />
        <div className="small">
          {requireContact
            ? <><b>Only results with an email or phone number are saved.</b> Everything below is still read, but posts without a way to contact the buyer are skipped. </>
            : <><b>All matches are saved</b>, even without contact details. </>}
          Change this in <Link className="link" to="/setup#step-3">Get started → Where you sell</Link>. Organisations with contacts come from{' '}
          <Link className="link" to="/find-clients"><Building2 size={12} className="inline-icon" /> Find clients</Link>.
        </div>
      </div>

      {/* 1 ── Automatic */}
      <section className="card">
        <SectionHead n={1} id="auto" title={<><Sparkles size={16} className="inline-icon" /> Automatic — no setup</>}
          text="News and project searches for each offering, built from its category and Finder keywords. Updated whenever offerings change.">
          <label className="switch">
            <input type="checkbox" checked={autoOn} onChange={toggleAuto} />
            <span>{autoOn ? 'On' : 'Off'}</span>
          </label>
          <button className="btn sm" onClick={() => sync()} disabled={syncing || !autoOn}>
            <RefreshCw size={14} className={syncing ? 'spin' : ''} /> {syncing ? 'Updating…' : 'Update'}
          </button>
        </SectionHead>
        {syncMsg && <div className="onotice" style={{ marginTop: 12, marginBottom: 0 }}>{syncMsg}</div>}
        {autoOn && byOffering.length === 0 && !syncing && (
          <p className="small muted">No automatic searches yet. Click <b>Update</b>. Your offerings must be active and have a category.</p>
        )}
        {byOffering.map(({ o, list }) => (
          <div key={o.id} className="auto-group">
            <div className="auto-head"><b>{o.name}</b><span className="small muted">{list.filter((x) => x.active).length} of {list.length} active</span></div>
            {list.map((s) => (
              <div key={s.id} className={`auto-row ${s.active ? '' : 'paused'}`}>
                <span className="tag muted-tag">{kindLabel(s)}</span>
                <span className="auto-name ellipsis" title={s.name}>{s.kind === 'freelancer' ? s.query : s.name.split(' · ').slice(2).join(' · ') || s.name}</span>
                <SourceState s={s} requireContact={requireContact} />
                <button className="icon-btn" title="Test" onClick={() => test(s)}><FlaskConical size={14} /></button>
                <button className="icon-btn" title={s.active ? 'Pause' : 'Resume'} onClick={() => togglePause(s)}>{s.active ? <Pause size={14} /> : <Play size={14} />}</button>
              </div>
            ))}
          </div>
        ))}
        <p className="small muted" style={{ marginBottom: 0 }}>
          More searches: add words in <Link className="link" to="/offerings">Offerings → Finder keywords</Link> (e.g. "smart class, atal tinkering lab").
        </p>
      </section>

      {/* 2 ── Platforms */}
      <section className="card">
        <SectionHead n={2} id="platforms" title={<><Plug size={16} className="inline-icon" /> Ready-made platforms</>}
          text="One click to connect. Checked every 3 hours, reading only pages the site allows (robots.txt)." />
        <div className="platforms">
          {PLATFORMS.filter((p) => p.preset !== 'any').map((p) => {
            const on = connected.has(p.preset);
            return (
              <div key={p.preset} className={`platform ${on ? 'on' : ''}`}>
                <div className="platform-head"><Plug size={18} /><b>{p.name}</b></div>
                <p className="small muted">{p.blurb}</p>
                <div className="chips">{p.tags.map((t) => <span key={t} className="chip static">{t}</span>)}</div>
                <button className={`btn sm ${on ? '' : 'primary'}`} onClick={() => connect(p)}>
                  {on ? <><CheckCircle2 size={14} /> Connected · Test</> : <><Plug size={14} /> Connect</>}
                </button>
              </div>
            );
          })}
          <div className="platform">
            <div className="platform-head"><Plug size={18} /><b>State tender portals</b></div>
            <p className="small muted">Latest tenders from your state's eProcurement portal. Connect every state you sell in.</p>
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
      </section>

      {/* 3 ── Your sources */}
      <section className="card">
        <SectionHead n={3} id="yours" title="Your sources" text="Connected platforms and sources you added. Click Test to see what a source finds right now." />
        {ownRows.length === 0 ? (
          <p className="small muted" style={{ marginBottom: 0 }}>None yet. Connect a platform above, or add your own below.</p>
        ) : (
          <div className="table-scroll">
            <table className="otable src-table">
              <thead><tr><th>Source</th><th>Type</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {ownRows.map((s) => (
                  <tr key={s.id} className={s.active ? '' : 'paused'}>
                    <td>
                      <b>{s.name}</b>
                      <div className="small muted ellipsis" title={s.url || s.query}>
                        {s.kind === 'freelancer' ? `Search: ${s.query}` : s.kind === 'api' ? `${(s.url ?? '').split('?')[0]}${s.query ? ` · ${s.query}` : ''}` : s.url}
                        {offName(s.offering_id) ? ` · ${offName(s.offering_id)}` : ''}
                      </div>
                    </td>
                    <td>
                      <span className="tag muted-tag">{kindLabel(s)}</span>
                      {s.kind === 'api' && <span className={`tag ${s.api?.has_key || s.api?.auth === 'none' ? 'green-tag' : 'warn-tag'}`} style={{ marginLeft: 4 }}><KeyRound size={11} className="inline-icon" /> {s.api?.auth === 'none' ? 'No key' : s.api?.has_key ? 'Key saved' : 'Key missing'}</span>}
                    </td>
                    <td><SourceState s={s} requireContact={requireContact} />{s.last_error && <div className="small danger-text ellipsis" title={s.last_error}>{s.last_error}</div>}</td>
                    <td className="src-actions">
                      <button className="icon-btn" title="Test" onClick={() => test(s)}><FlaskConical size={15} /></button>
                      <button className="icon-btn" title={s.active ? 'Pause' : 'Resume'} onClick={() => togglePause(s)}>{s.active ? <Pause size={15} /> : <Play size={15} />}</button>
                      <button className="icon-btn" title="Edit" onClick={() => setEditing({ ...s })}><Pencil size={15} /></button>
                      <button className="icon-btn danger-text" title="Delete" onClick={() => remove(s)}><Trash2 size={15} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 4 ── Add your own */}
      <section className="card">
        <SectionHead n={4} id="add" title={<><Globe size={16} className="inline-icon" /> Add your own</>}
          text="Paste any page that lists requirements, tenders or projects: a portal, a directory, a blog, an RSS feed or an API. The app checks how to read it and shows what it finds first." />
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
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn" onClick={() => setEditing({ kind: 'rss', active: true })}><Rss size={15} /> Add Google Alert / RSS</button>
          <button className="btn" onClick={() => connect({ preset: 'api' })}><KeyRound size={15} /> Connect an API</button>
          <button className="btn ghost" onClick={() => setEditing({ kind: 'webpage', active: true, follow: false, name: '' })}><Plus size={15} /> Add a page by hand</button>
        </div>
        <button className="link-btn" style={{ marginTop: 14 }} onClick={() => setShowOwn((v) => !v)}>
          <ChevronDown size={14} className="inline-icon" /> {showOwn ? 'Hide' : 'How to make'} a Google Alert (free, 2 minutes)
        </button>
        {showOwn && <div className="probe-result">
          <ol className="steps">
            <li>Open <a className="link" href="https://www.google.com/alerts" target="_blank" rel="noreferrer">google.com/alerts</a> and sign in with your Google account.</li>
            <li>Type one search from the list below, then click <b>Show options</b>.</li>
            <li>Set <b>How often: As-it-happens</b>, <b>Region: India</b> (or any), and <b>Deliver to: RSS feed</b>. Click <b>Create alert</b>.</li>
            <li>Right-click the RSS icon next to the alert, <b>Copy link address</b>, and add it with <b>Add Google Alert / RSS</b>.</li>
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
      </section>

      {/* 5 ── Save button */}
      <section id="save"><SaveButtonCard /></section>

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
export default function SourcesPage() {
  const [offerings, setOfferings] = useState([]);
  const [requireContact, setRequireContact] = useState(true);
  useEffect(() => {
    supabase.from('offerings').select('id, name, description, category').order('created_at').then(({ data }) => setOfferings(data ?? []));
    supabase.from('bot_settings').select('require_contact').eq('id', 1).maybeSingle().then(({ data }) => setRequireContact(data?.require_contact !== false));
  }, []);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1><Rss size={22} className="inline-icon" /> Sources</h1>
          <p className="muted">Where the Opportunity Finder looks for buyers. Everything here is checked automatically every 3 hours.</p>
        </div>
        <Link className="btn ghost" to="/opportunities">See opportunities</Link>
      </div>
      <Sources offerings={offerings} requireContact={requireContact} />
    </div>
  );
}
