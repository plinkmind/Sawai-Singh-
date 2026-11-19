import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Plus, Trash2, Search, ShieldCheck, ExternalLink, KeyRound, Bot, Upload, Users, ChevronDown } from 'lucide-react';
import { supabase, timeAgo } from '../lib/supabase';
import { invokeFn } from '../components/AutopilotSettings';
import { SecretField } from '../components/ChannelsSettings';

import { ideasFor, onOpenStreetMap } from '../finder/setupPlan';
import { COUNTRIES, DIRECTORIES, DIRECTORY_COUNTRIES, directoryName } from '../finder/directories';
import { useTeam } from '../lib/team';

const STATUS = {
  verified: { cls: 'on-tag', text: 'Verified email' },
  domain_ok: { cls: 'on-tag', text: 'Checked email' },
  risky: { cls: 'warn-tag', text: 'Not verified' },
  invalid: { cls: 'danger-tag', text: 'Email doesn\'t work' },
};
export const EmailStatus = ({ status }) => (status && STATUS[status]
  ? <span className={`tag ${STATUS[status].cls}`} title={status === 'domain_ok' ? 'Published on their own website, and their email domain receives mail' : ''}>
      <ShieldCheck size={12} className="inline-icon" /> {STATUS[status].text}
    </span>
  : null);

// Where Find clients looks. OpenStreetMap is free with no key, so it's the default.
export const PROVIDERS = [
  { value: 'osm', label: 'OpenStreetMap — free, no key needed', help: 'Public map of real organisations (schools, hospitals, hotels, builders, offices…) with their listed phone, email and website. Type a kind of organisation and a city.' },
  { value: 'directory', label: 'Business directories — Yelp, Yellow Pages, BBB, Yell, Gelbe Seiten, True Local…', help: 'Finds businesses listed on the directory you choose (US, Canada, Germany, UK, Australia, UAE), then reads each one\'s own website for its email and phone. Needs the free Serper key below; about 1–2 Serper searches per business.' },
  { value: 'serper', label: 'Maps via Serper — free 2,500 searches, no card', help: 'Google Maps results through Serper.dev. Easiest to start.' },
  { value: 'google', label: 'Google Maps (Places API) — needs a card', help: 'Official Google API; free monthly allowance, then paid.' },
  { value: 'apollo', label: 'Apollo.io — decision makers by job title', help: 'Finds people like Principals or Hospital Administrators and reveals their work email (uses Apollo credits).' },
];
const TITLE_IDEAS = ['Principal', 'Director', 'Administrator', 'Chairman', 'Head of Training', 'Marketing Head', 'Founder', 'CEO', 'Medical Superintendent'];

export const providerName = (p, s) => (p === 'directory' ? directoryName(s?.directory) : PROVIDERS.find((x) => x.value === p)?.label.split(' — ')[0] ?? 'Google Maps');

// 'auto' = the app picks: the free map when it can list this kind of organisation, else Google Maps through your key
const empty = { provider: 'auto', query: '', titles: '', keywords: '', city: '', offering_id: '', max_results: 20, every_days: 7, auto_email: true, active: true, directory: '', country: 'in' };

// simple CSV reader (quoted cells, commas, new lines)
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
const COLS = {
  email: /e-?mail/i, website: /web|site|domain|url/i, organization: /company|organi[sz]ation|account|school|hospital|business|firm/i,
  name: /^(full ?name|name|contact|person|first ?name)$/i, title: /title|designation|position|role/i, phone: /phone|mobile|contact ?no/i, city: /city|location|town/i,
};
function csvToRows(text) {
  const all = parseCsv(text);
  if (all.length < 2) return [];
  const head = all[0].map((h) => h.trim());
  const idx = {};
  for (const [k, re] of Object.entries(COLS)) idx[k] = head.findIndex((h) => re.test(h) && !Object.values(idx).includes(head.indexOf(h)));
  return all.slice(1).map((r) => Object.fromEntries(Object.entries(idx).filter(([, i]) => i >= 0).map(([k, i]) => [k, (r[i] ?? '').trim()])));
}

export default function FindClients() {
  const { isAdmin } = useTeam();
  const [searches, setSearches] = useState([]);
  const [offerings, setOfferings] = useState([]);
  const [settings, setSettings] = useState({});
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const load = async () => {
    const { data, error: e } = await supabase.from('prospect_searches').select('*').order('created_at', { ascending: false });
    if (e) setError(e.message.includes('prospect_searches') ? 'Run supabase/migrations/016_client_finder.sql in Supabase first.' : e.message);
    setSearches(data ?? []);
    const { data: s } = await supabase.from('bot_settings').select('*').eq('id', 1).maybeSingle();
    setSettings(s ?? {});
  };
  useEffect(() => {
    load();
    supabase.from('offerings').select('id, name, category').eq('active', true).order('created_at').then(({ data }) => setOfferings(data ?? []));
  }, []);

  const offering = offerings.find((o) => o.id === form.offering_id);
  const has = settings.has_secret ?? {};
  const month = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
  const hunterUsed = settings.hunter_used?.month === month ? Number(settings.hunter_used.credits) || 0 : 0;

  const add = async (e) => {
    e.preventDefault();
    setError('');
    const apollo = form.provider === 'apollo';
    if (!apollo && !form.query.trim()) return setError('Write what kind of organisation to find, e.g. CBSE schools.');
    if (!apollo && !form.city.trim()) return setError('Write where to look: a city or a state, e.g. Jaipur.');
    let provider = form.provider;
    if (provider === 'auto') {
      provider = onOpenStreetMap(form.query) ? 'osm' : has.serper_key ? 'serper' : has.google_places_key ? 'google' : '';
      if (!provider) return setError(`The free map can't list "${form.query.trim()}". Try a kind it knows (schools, colleges, hospitals, hotels, builders, architects, factories, government offices…), or save a Serper key under Keys below to search Google Maps for anything.`);
    }
    if (apollo && !form.titles.trim()) return setError('Write the job titles to find, e.g. Principal, Director.');
    if (provider === 'directory' && !form.directory) return setError('Choose which directory to search.');
    if (provider === 'directory' && !has.serper_key) return setError('Directory searches need the free Serper API key. Save it under Keys at the bottom of this page first.');
    const { directory, country, ...rest } = form;
    // directory / country only when used (so this still works before 028_directories.sql is run)
    const where = provider === 'directory'
      ? { directory, country: DIRECTORIES.find((d) => d.id === directory)?.gl ?? 'us', max_results: Math.min(30, form.max_results) }
      : (provider === 'serper' || provider === 'google') && country !== 'in' ? { country } : {};
    const { data, error: err } = await supabase.from('prospect_searches')
      .insert({
        ...rest, ...where, provider, query: form.query.trim() || null, titles: form.titles.trim() || null, keywords: form.keywords.trim() || null,
        city: form.city.trim() || null, offering_id: form.offering_id || null,
      }).select().single();
    if (err) return setError(/directory|country/.test(err.message) ? 'Run supabase/migrations/028_directories.sql in Supabase first.' : err.message);
    setForm((f) => ({ ...empty, offering_id: f.offering_id, city: f.city, provider: f.provider, directory: f.directory, country: f.country }));
    await load();
    run(data);
  };

  const run = async (s) => {
    setBusy(s.id);
    setResult(null);
    setError('');
    try {
      const r = await invokeFn('finder', { action: 'prospect_run', search_id: s.id });
      setResult({ search: s, ...r });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
      load();
    }
  };
  const update = async (s, patch) => { await supabase.from('prospect_searches').update(patch).eq('id', s.id); load(); };
  const remove = async (s) => {
    if (!confirm(`Delete the search "${s.query}${s.city ? ` in ${s.city}` : ''}"? Organisations already found stay in Opportunities.`)) return;
    await supabase.from('prospect_searches').delete().eq('id', s.id);
    load();
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1><Building2 size={22} className="inline-icon" /> Organisation searches</h1>
          <p className="muted">
            Optional. Lists real organisations of one kind in one place (e.g. schools in Jaipur), reads each one&apos;s own website for its official
            email and phone, and checks the email works. Buyers who are asking right now come from <Link className="link" to="/automation">Discovery sources</Link>.
          </p>
        </div>
      </div>
      {error && <div className="error">{error}</div>}

      <AutoLists settings={settings} searches={searches} isAdmin={isAdmin} onChanged={load} />

      <form className="card" onSubmit={add}>
        <h2 className="card-title"><Search size={16} className="inline-icon" /> Add a list yourself</h2>
        <p className="small muted" style={{ marginTop: -6 }}>Optional, on top of the automatic ones. Lists real organisations of one kind in one place, reads each one&apos;s own website for its official email and phone, and checks the email works.</p>
        <div className="list-form">
          <label className="field"><span>Who</span>
            <input value={form.query} placeholder="e.g. CBSE schools" onChange={(e) => setForm((f) => ({ ...f, query: e.target.value, keywords: f.provider === 'apollo' ? e.target.value : f.keywords }))} />
          </label>
          <label className="field"><span>Where</span>
            <input value={form.city} placeholder={form.provider === 'directory' || form.country !== 'in' ? 'City, e.g. Toronto' : 'City or state, e.g. Jaipur'} onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))} />
          </label>
          <label className="field"><span>For which offering</span>
            <select value={form.offering_id} onChange={(e) => setForm((f) => ({ ...f, offering_id: e.target.value }))}>
              <option value="">Choose…</option>
              {offerings.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
          <button className="btn primary" disabled={!!busy}><Plus size={16} /> Add and search</button>
        </div>
        <div className="chips" style={{ marginTop: 2 }}>
          {ideasFor(offering?.category ?? offering?.name ?? '').map((q) => (
            <button type="button" key={q} className={`chip ${form.query === q ? 'on' : ''}`} onClick={() => setForm((f) => ({ ...f, query: q }))}>{q}</button>
          ))}
        </div>
        <div className="dir-pick">
          <span className="small muted">Search a business directory:</span>
          <select value={form.provider === 'directory' ? form.directory : ''} aria-label="Business directory"
            onChange={(e) => setForm((f) => (e.target.value ? { ...f, provider: 'directory', directory: e.target.value } : { ...f, provider: 'auto', directory: '' }))}>
            <option value="">No — use the map (India and more)</option>
            {DIRECTORY_COUNTRIES.map((c) => (
              <optgroup key={c} label={c}>
                {DIRECTORIES.filter((d) => d.country === c).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </optgroup>
            ))}
          </select>
          {form.provider === 'directory' && <small className="muted">e.g. Who: <i>dentists</i>, Where: <i>Toronto</i>. Contacts come from each business&apos;s own website, not from the directory.</small>}
        </div>
        <details className="src-more">
          <summary><ChevronDown size={14} className="fold-arrow" /> More options</summary>
          <div className="form-grid" style={{ marginTop: 10 }}>
            <label className="field" style={{ gridColumn: '1 / -1' }}><span>Where to look</span>
              <select value={form.provider} onChange={(e) => setForm((f) => ({ ...f, provider: e.target.value }))}>
                <option value="auto">Automatic — the free map when it can, else Google Maps with your key</option>
                {PROVIDERS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
              <small className="muted">{PROVIDERS.find((p) => p.value === form.provider)?.help}</small>
            </label>
            {form.provider === 'directory' && (
              <label className="field" style={{ gridColumn: '1 / -1' }}><span>Directory</span>
                <select value={form.directory} onChange={(e) => setForm((f) => ({ ...f, directory: e.target.value }))}>
                  <option value="">Choose…</option>
                  {DIRECTORY_COUNTRIES.map((c) => (
                    <optgroup key={c} label={c}>{DIRECTORIES.filter((d) => d.country === c).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</optgroup>
                  ))}
                </select>
              </label>
            )}
            {(form.provider === 'serper' || form.provider === 'google') && (
              <label className="field"><span>Country</span>
                <select value={form.country} onChange={(e) => setForm((f) => ({ ...f, country: e.target.value }))}>
                  {COUNTRIES.map((c) => <option key={c.gl} value={c.gl}>{c.name}</option>)}
                </select>
              </label>
            )}
            {form.provider === 'apollo' && (
              <label className="field" style={{ gridColumn: '1 / -1' }}><span>Job titles (comma between)</span>
                <input value={form.titles} placeholder="e.g. Principal, Director" onChange={(e) => setForm((f) => ({ ...f, titles: e.target.value }))} />
                <div className="chips" style={{ marginTop: 6 }}>
                  {TITLE_IDEAS.map((t) => (
                    <button type="button" key={t} className="chip" onClick={() => setForm((f) => ({ ...f, titles: [f.titles, t].filter(Boolean).join(', ') }))}>{t}</button>
                  ))}
                </div>
              </label>
            )}
            <label className="field"><span>How many per search</span>
              <select value={form.max_results} onChange={(e) => setForm((f) => ({ ...f, max_results: Number(e.target.value) }))}>
                <option value={20}>20</option>{form.provider === 'directory' ? <option value={30}>30</option> : <><option value={40}>40</option><option value={60}>60</option></>}
              </select>
            </label>
            <label className="field"><span>Look again for new ones every</span>
              <select value={form.every_days} onChange={(e) => setForm((f) => ({ ...f, every_days: Number(e.target.value) }))}>
                <option value={7}>week</option><option value={14}>2 weeks</option><option value={30}>month</option>
              </select>
            </label>
            <label className="check" style={{ gridColumn: '1 / -1' }}>
              <input type="checkbox" checked={form.auto_email} onChange={(e) => setForm((f) => ({ ...f, auto_email: e.target.checked }))} />
              <span><Bot size={14} className="inline-icon" /> Autopilot emails the ones with a checked email (introduction, one follow-up)</span>
            </label>
          </div>
        </details>
      </form>

      {result && (
        <div className="card">
          <h2 className="card-title">Results for &quot;{result.search.query}{result.search.city ? ` in ${result.search.city}` : ''}&quot;</h2>
          <p className="small">
            {providerName(result.search.provider, result.search)} found <b>{result.found}</b> · new <b>{result.new}</b> · saved <b>{result.saved}</b> · with a working email <b>{result.verified}</b>
            {result.no_contact ? ` · ${result.no_contact} without an email or phone (not saved)` : ''}
            {result.no_website ? ` · ${result.no_website} without a website (skipped)` : ''}
            {result.hunter_credits_left !== null && result.hunter_credits_left !== undefined ? ` · Hunter credits left this month: ${result.hunter_credits_left}` : ''}
            {result.apollo_credits_left !== null && result.apollo_credits_left !== undefined ? ` · Apollo credits left this month: ${result.apollo_credits_left}` : ''}
          </p>
          {result.preview?.length > 0 && (
            <div className="table-scroll">
              <table className="otable">
                <thead><tr><th>Organisation</th><th>Contact</th><th>Email</th><th></th><th>Phone</th></tr></thead>
                <tbody>
                  {result.preview.map((p) => (
                    <tr key={p.website}>
                      <td>{p.website ? <a className="link" href={p.website} target="_blank" rel="noreferrer">{p.name}</a> : p.name}</td>
                      <td className="small">{p.contact || '—'}</td>
                      <td>{p.email || <span className="muted">not found</span>}{p.email_source === 'hunter' ? <span className="muted small"> (Hunter)</span> : p.email_source === 'apollo' ? <span className="muted small"> (Apollo)</span> : ''}</td>
                      <td><EmailStatus status={p.email_status} /></td>
                      <td>{p.phone || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Link className="btn sm" to="/opportunities">Open Opportunities</Link>
        </div>
      )}

      <div className="card">
        <h2 className="card-title">Your lists</h2>
        {searches.length === 0 ? <p className="small muted">None yet. Add one above, e.g. CBSE schools in Jaipur.</p> : (
          <div className="src-list">
            {searches.map((s) => (
              <div key={s.id} className={`src-row ${s.active ? 'on' : ''}`}>
                <div className="src-main">
                  <b>{s.provider === 'apollo' ? s.titles : s.query}{s.provider === 'apollo' && s.query ? ` at ${s.query}` : ''}{s.city ? ` in ${s.city}` : ''}</b>
                  <span className="small muted">
                    {offerings.find((o) => o.id === s.offering_id)?.name ?? 'No offering'} · {providerName(s.provider, s)} · every {s.every_days} days{s.auto ? ' · automatic, from your offerings' : ''}
                  </span>
                  <span className={`small ${s.last_error ? 'danger-text' : 'muted'}`}>
                    {s.last_error ? `Problem: ${s.last_error}` : s.last_run_at ? `Last search ${timeAgo(s.last_run_at)} · ${s.last_found ?? 0} new` : 'Not searched yet'}
                  </span>
                </div>
                <button className="btn sm" onClick={() => run(s)} disabled={!!busy}><Search size={14} /> {busy === s.id ? 'Searching…' : 'Search now'}</button>
                <button className="icon-btn" title={s.auto_email ? 'Autopilot emails these: click to stop' : 'Let Autopilot email the checked ones'} aria-pressed={!!s.auto_email} onClick={() => update(s, { auto_email: !s.auto_email })}><Bot size={15} className={s.auto_email ? 'accent-text' : 'muted'} /></button>
                <button className="icon-btn" title="Delete" onClick={() => remove(s)}><Trash2 size={15} /></button>
                <label className="switch" title={s.active ? 'Turn off' : 'Turn on'}><input type="checkbox" checked={s.active} onChange={() => update(s, { active: !s.active })} aria-label={`${s.query || s.titles} ${s.city || ''}`} /></label>
              </div>
            ))}
          </div>
        )}
      </div>

      <ImportList offerings={offerings} />

      {isAdmin && (<details className="card fold-card">
        <summary><KeyRound size={16} /> Keys <span className="small muted">optional: Google Maps through Serper, Apollo, Hunter</span><ChevronDown size={16} className="fold-arrow" /></summary>
        <div className="form-grid">
          <SecretField name="serper_key" label="Serper API key (free, no card)" has={has.serper_key} placeholder="From serper.dev → API key" onSaved={load} />
          <SecretField name="google_places_key" label="Google Places API key" has={has.google_places_key} placeholder="AIza…" onSaved={load} />
          <SecretField name="apollo_key" label="Apollo.io API key" has={has.apollo_key} placeholder="Apollo → Settings → Integrations → API" onSaved={load} />
          <SecretField name="hunter_key" label="Hunter.io API key (optional)" has={has.hunter_key} placeholder="From hunter.io → API" onSaved={load} />
          <label className="field">
            <span>Hunter credits per month</span>
            <input type="number" min={0} value={settings.hunter_credit_limit ?? 50}
              onChange={(e) => setSettings((p) => ({ ...p, hunter_credit_limit: e.target.value }))}
              onBlur={(e) => supabase.from('bot_settings').update({ hunter_credit_limit: Number(e.target.value) || 0 }).eq('id', 1)} />
            <small className="muted">Used this month: {hunterUsed}. Free plan: 50. Finding an email = 1, checking one = 0.5.</small>
          </label>
          <label className="field">
            <span>Apollo credits per month</span>
            <input type="number" min={0} value={settings.apollo_credit_limit ?? 50}
              onChange={(e) => setSettings((p) => ({ ...p, apollo_credit_limit: e.target.value }))}
              onBlur={(e) => supabase.from('bot_settings').update({ apollo_credit_limit: Number(e.target.value) || 0 }).eq('id', 1)} />
            <small className="muted">Used this month: {settings.apollo_used?.month === month ? settings.apollo_used.credits : 0}. Each revealed email = 1 credit.</small>
          </label>
        </div>
        <p className="small muted" style={{ marginBottom: 0 }}>
          Setup steps: <b>docs/FINDING-BUYERS.md</b>. Google Maps is only used to find organisations; per Google&apos;s terms the app keeps only the place ID,
          and everything else comes from the organisation&apos;s own website. <a className="link" href="https://developers.google.com/maps/billing-and-pricing/pricing" target="_blank" rel="noreferrer">Google pricing <ExternalLink size={11} className="inline-icon" /></a>
        </p>
      </details>)}
    </div>
  );
}

// ───────────── Import a list (Sales Navigator, event attendees, Apollo / Clutch exports…) ─────────────
function ImportList({ offerings }) {
  const [rows, setRows] = useState([]);
  const [file, setFile] = useState('');
  const [opts, setOpts] = useState({ label: '', offering_id: '', auto_email: true });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const pick = async (f) => {
    if (!f) return;
    setMsg('');
    const r = csvToRows(await f.text());
    setRows(r);
    setFile(f.name);
    setOpts((o) => ({ ...o, label: o.label || f.name.replace(/\.(csv|txt)$/i, '') }));
    if (!r.length) setMsg('No rows found. The first row must be column names, e.g. Name, Company, Email, Website, Title, Phone, City.');
  };
  const go = async () => {
    setBusy(true);
    setMsg('Checking every email…');
    try {
      const r = await invokeFn('finder', { action: 'import_list', rows: rows.slice(0, 500), ...opts, offering_id: opts.offering_id || null });
      setMsg(`Imported ${r.saved} (skipped ${r.skipped_known} already in the app): ${r.verified} verified, ${r.checked} checked, ${r.not_verified} not verified, ${r.invalid} not working, ${r.no_email} without email.`);
      setRows([]);
      setFile('');
    } catch (err) { setMsg(err.message); } finally { setBusy(false); }
  };
  const withEmail = rows.filter((r) => r.email).length;
  return (
    <details className="card fold-card">
      <summary><Users size={16} /> Import a list you already have (CSV) <ChevronDown size={16} className="fold-arrow" /></summary>
      <p className="small muted">
        Lists you already have: leads you saved from LinkedIn Sales Navigator, event or expo attendees, an Apollo export, a directory you bought.
        Columns like <b>Name, Company, Email, Website, Title, Phone, City</b> are recognised. Every email is checked; rows without an email get one from their website.
      </p>
      <div className="form-grid">
        <label className="field"><span>CSV file (max 500 rows)</span>
          <label className="btn sm file-btn"><Upload size={14} /> {file || 'Choose file'}<input type="file" accept=".csv,text/csv,.txt" hidden onChange={(e) => pick(e.target.files?.[0])} /></label>
          {rows.length > 0 && <small className="muted">{rows.length} rows · {withEmail} with an email · columns: {Object.keys(rows[0]).join(', ')}</small>}
        </label>
        <label className="field"><span>Name of this list</span>
          <input value={opts.label} placeholder="e.g. Education expo Jaipur 2026" onChange={(e) => setOpts((o) => ({ ...o, label: e.target.value }))} />
        </label>
        <label className="field"><span>For which offering</span>
          <select value={opts.offering_id} onChange={(e) => setOpts((o) => ({ ...o, offering_id: e.target.value }))}>
            <option value="">Choose…</option>
            {offerings.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
        <label className="check" style={{ alignSelf: 'end' }}>
          <input type="checkbox" checked={opts.auto_email} onChange={(e) => setOpts((o) => ({ ...o, auto_email: e.target.checked }))} />
          <span>Autopilot emails the verified ones</span>
        </label>
      </div>
      <div className="row-end">
        {msg && <span className="small muted">{msg}</span>}
        <button className="btn primary" onClick={go} disabled={busy || !rows.length}><Upload size={15} /> {busy ? 'Importing…' : `Import ${rows.length || ''}`}</button>
      </div>
    </details>
  );
}

// The lists PlinkMind builds by itself from your offerings and market (supabase/functions/finder/autosearch.ts)
function AutoLists({ settings, searches, isAdmin, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const on = settings.auto_org_searches !== false;
  const auto = searches.filter((s) => s.auto);
  const by = auto.reduce((m, s) => { const k = s.provider === 'directory' ? directoryName(s.directory) : providerName(s.provider, s); m[k] = (m[k] ?? 0) + 1; return m; }, {});
  const rebuild = async () => {
    setBusy(true); setMsg('');
    try {
      const r = await invokeFn('finder', { action: 'sync' });
      const l = r?.lists ?? {};
      setMsg(l.skipped || l.error || `${l.total ?? 0} automatic lists${l.added ? `, ${l.added} new` : ''}${l.removed ? `, ${l.removed} no longer needed removed` : ''}.${l.note ? ` ${l.note}` : ''}`);
    } catch (e) { setMsg(e.message); }
    setBusy(false);
    onChanged();
  };
  const toggle = async () => {
    const { error } = await supabase.from('bot_settings').update({ auto_org_searches: !on }).eq('id', 1);
    if (error) return setMsg(/auto_org_searches/.test(error.message) ? 'Run supabase/migrations/028_directories.sql in Supabase first.' : error.message);
    await rebuild();
  };
  return (
    <div className="card auto-lists">
      <div className="card-head">
        <h2 className="card-title" style={{ margin: 0 }}><Bot size={16} className="inline-icon" /> Automatic lists from your offerings</h2>
        {isAdmin && <label className="switch" title={on ? 'Turn off' : 'Turn on'}><input type="checkbox" checked={on} onChange={toggle} aria-label="Automatic lists from your offerings" /></label>}
      </div>
      <p className="small muted" style={{ margin: '4px 0 8px' }}>
        {on
          ? <>For each offering, PlinkMind searches the customers who buy it (&quot;Who buys it&quot; in <Link className="link" to="/settings">Business profile</Link>) in your market: business directories for the US, Canada, Germany, UK, Australia and UAE, the free map for India, Google Maps elsewhere, and Apollo for decision makers. Rebuilt every hour when offerings, market or keys change; each list repeats every 1–2 weeks and new contacts go to Opportunities (and to Autopilot when it&apos;s on).</>
          : 'Off: only the lists you add yourself run.'}
      </p>
      {on && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {Object.entries(by).map(([k, n]) => <span key={k} className="chip static">{k} · {n}</span>)}
          {!auto.length && <span className="small muted">None yet: press Build now (or they appear within the hour).</span>}
          {isAdmin && <button className="btn sm" onClick={rebuild} disabled={busy}><Search size={14} /> {busy ? 'Building…' : 'Build now'}</button>}
        </div>
      )}
      {msg && <p className="small" style={{ marginBottom: 0 }}>{msg}</p>}
    </div>
  );
}
