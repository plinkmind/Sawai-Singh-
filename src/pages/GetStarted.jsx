// Get started: the one page that sets the whole app to work.
//
//  Top:    live status — is every automatic part actually running?
//  Below:  5 steps — company website → what you sell → where you sell → start finding → let the bot contact them
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Rocket, Globe, Boxes, MapPin, Radar, Bot, CheckCircle2, AlertTriangle, Circle, Plus, Sparkles, RefreshCw, ArrowRight, ShieldCheck,
} from 'lucide-react';
import { supabase, timeAgo } from '../lib/supabase';
import { invokeFn } from '../components/AutopilotSettings';
import { customersOf, planSearches } from '../finder/setupPlan';

const HOUR = 3600000;

// ───────────── Live status ─────────────
function buildStatus({ s, offerings, searches, sources, withContact, leads }) {
  const lastRunAt = s.finder_last_run?.at
    ?? sources.map((x) => x.last_fetched_at).filter(Boolean).sort().pop()
    ?? null;
  const runAge = lastRunAt ? Date.now() - new Date(lastRunAt).getTime() : Infinity;
  const searchErrors = searches.filter((x) => x.last_error);
  return [
    {
      label: 'Company website and contact details',
      state: s.website && (s.contact_email || s.contact_phone) ? 'ok' : 'todo',
      detail: s.website ? s.website : 'Add your website in step 1.',
      to: '#step-1',
    },
    {
      label: 'What you sell',
      state: offerings.length ? (offerings.every((o) => o.target_customers) ? 'ok' : 'warn') : 'todo',
      detail: offerings.length
        ? `${offerings.length} active ${offerings.length === 1 ? 'offering' : 'offerings'}${offerings.some((o) => !o.target_customers) ? ' · add "who buys it" to each' : ''}`
        : 'Add at least one offering in step 2.',
      to: '#step-2',
    },
    {
      label: 'Where you sell',
      state: s.target_cities ? 'ok' : 'todo',
      detail: s.target_cities || 'Add your cities in step 3.',
      to: '#step-3',
    },
    {
      label: 'Client searches',
      state: searches.filter((x) => x.active).length ? (searchErrors.length ? 'warn' : 'ok') : 'todo',
      detail: searches.length
        ? `${searches.filter((x) => x.active).length} active, repeated weekly${searchErrors.length ? ` · ${searchErrors.length} with a problem (see Find clients)` : ''}`
        : 'Click "Start finding clients" in step 4.',
      to: searches.length ? '/find-clients' : '#step-4',
    },
    {
      label: 'Automatic schedule (every 3 hours)',
      state: runAge < 4 * HOUR ? 'ok' : lastRunAt ? 'warn' : 'todo',
      detail: lastRunAt
        ? `Last automatic check ${timeAgo(lastRunAt)}${runAge >= 4 * HOUR ? ' — the schedule may not be running. Check 006_schedule.sql in the README.' : ''}`
        : 'Not run yet. Deploy the finder function and run 006_schedule.sql (README section 3).',
      to: null,
    },
    {
      label: 'Only keep results with a contact',
      state: s.require_contact !== false ? 'ok' : 'warn',
      detail: s.require_contact !== false ? 'On: everything saved has an email or a phone number.' : 'Off: results without contact details are kept too.',
      to: '#step-3',
    },
    {
      label: 'Bot contacts clients (Autopilot)',
      state: s.autopilot_on ? (s.sender_email ? 'ok' : 'warn') : 'todo',
      detail: s.autopilot_on
        ? (s.autopilot_test_email ? `On, in test mode: every email goes to ${s.autopilot_test_email}` : `On: emails go to real clients from ${s.sender_email || '(no sender email!)'}`)
        : 'Off. Turn it on in step 5 when you are ready.',
      to: '#step-5',
    },
    {
      label: 'Results so far',
      state: withContact ? 'ok' : 'todo',
      detail: `${withContact} opportunities with a contact · ${leads} leads`,
      to: '/opportunities',
    },
  ];
}

const ICON = {
  ok: <CheckCircle2 size={18} className="st-ok" />,
  warn: <AlertTriangle size={18} className="st-warn" />,
  todo: <Circle size={18} className="st-todo" />,
};

function StatusList({ items }) {
  return (
    <ul className="status-list">
      {items.map((i) => (
        <li key={i.label}>
          {ICON[i.state]}
          <div>
            <b>{i.label}</b>
            <div className="small muted">{i.detail}</div>
          </div>
          {i.to && (i.to.startsWith('#')
            ? <a className="btn sm ghost" href={i.to}>{i.state === 'ok' ? 'Edit' : 'Fix'}</a>
            : <Link className="btn sm ghost" to={i.to}>Open</Link>)}
        </li>
      ))}
    </ul>
  );
}

function Step({ n, id, icon: Icon, title, done, children }) {
  return (
    <section className={`card step ${done ? 'done' : ''}`} id={id}>
      <div className="step-head">
        <span className="step-num">{done ? <CheckCircle2 size={18} /> : n}</span>
        <h2 className="card-title" style={{ margin: 0 }}><Icon size={16} className="inline-icon" /> {title}</h2>
      </div>
      <div className="step-body">{children}</div>
    </section>
  );
}

// ───────────── Page ─────────────
export default function GetStarted() {
  const [s, setS] = useState(null);
  const [offerings, setOfferings] = useState([]);
  const [searches, setSearches] = useState([]);
  const [sources, setSources] = useState([]);
  const [counts, setCounts] = useState({ withContact: 0, leads: 0 });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    const [st, off, se, so, wc, ld] = await Promise.all([
      supabase.from('bot_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('offerings').select('*').order('created_at'),
      supabase.from('prospect_searches').select('*').order('created_at'),
      supabase.from('opportunity_sources').select('id, active, last_fetched_at, last_error'),
      supabase.from('opportunities').select('id', { count: 'exact', head: true }).neq('status', 'deleted')
        .or('contact_email.not.is.null,contact_phone.not.is.null'),
      supabase.from('leads').select('id', { count: 'exact', head: true }),
    ]);
    if (st.error) setError(st.error.message);
    setS(st.data ?? { id: 1 });
    setOfferings(off.data ?? []);
    setSearches(se.data ?? []);
    setSources(so.data ?? []);
    setCounts({ withContact: wc.count ?? 0, leads: ld.count ?? 0 });
  };
  useEffect(() => { load(); }, []);

  const flash = (t) => { setNotice(t); setTimeout(() => setNotice(''), 6000); };
  const saveSettings = async (patch) => {
    const { error: e } = await supabase.from('bot_settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', 1);
    if (e) {
      setError(e.message.includes('column') ? 'Run supabase/migrations/018_contact_rule_setup.sql in Supabase first.' : e.message);
      return false;
    }
    setS((p) => ({ ...p, ...patch }));
    return true;
  };

  const active = offerings.filter((o) => o.active !== false);
  const status = useMemo(
    () => (s ? buildStatus({ s, offerings: active, searches, sources, ...counts }) : []),
    [s, offerings, searches, sources, counts], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const ready = status.filter((x) => x.state === 'ok').length;

  if (!s) return <div className="page muted">Loading…</div>;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1><Rocket size={22} className="inline-icon" /> Get started</h1>
          <p className="muted">
            Add your website, what you sell and where. The app then finds real organisations with an email or phone number,
            checks them every few hours, and (once you turn on Autopilot) contacts them and books calls by itself.
          </p>
        </div>
        <button className="btn ghost" onClick={load}><RefreshCw size={16} /> Refresh</button>
      </div>
      {error && <div className="error">{error}</div>}
      {notice && <div className="onotice">{notice}</div>}

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 className="card-title" style={{ margin: 0 }}><ShieldCheck size={16} className="inline-icon" /> Is everything working?</h2>
          <span className="small muted">{ready} of {status.length} ready</span>
        </div>
        <div className="progress"><span style={{ width: `${Math.round((ready / status.length) * 100)}%` }} /></div>
        <StatusList items={status} />
      </div>

      <CompanyStep s={s} saveSettings={saveSettings} onOfferingsAdded={load} setError={setError} flash={flash} existing={offerings} />
      <OfferingsStep offerings={offerings} reload={load} setError={setError} />
      <WhereStep s={s} saveSettings={saveSettings} flash={flash} />
      <StartStep s={s} offerings={active} searches={searches} saveSettings={saveSettings} reload={load} setError={setError} flash={flash} />
      <AutopilotStep s={s} saveSettings={saveSettings} flash={flash} />
    </div>
  );
}

// ───────────── Step 1: company ─────────────
function CompanyStep({ s, saveSettings, onOfferingsAdded, setError, flash, existing }) {
  const [f, setF] = useState({ company_name: s.company_name ?? '', website: s.website ?? '', contact_email: s.contact_email ?? '', contact_phone: s.contact_phone ?? '' });
  const [reading, setReading] = useState(false);
  const [drafts, setDrafts] = useState(null);
  const [pick, setPick] = useState(new Set());

  const save = async (e) => {
    e.preventDefault();
    let website = f.website.trim();
    if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
    if (await saveSettings({ ...f, website })) { setF((p) => ({ ...p, website })); flash('Company details saved.'); }
  };

  const readSite = async () => {
    let url = f.website.trim();
    if (!url) return setError('Type your website address first.');
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    setReading(true);
    setError('');
    try {
      const r = await invokeFn('finder', { action: 'import_site', url });
      const fresh = (r.drafts ?? []).filter((d) => !existing.some((o) => o.name.toLowerCase() === d.name.toLowerCase()));
      setDrafts({ ...r, drafts: fresh });
      setPick(new Set(fresh.map((d) => d.name)));
      await saveSettings({ website: url });
    } catch (err) {
      setError(`Could not read the website: ${err.message}`);
    } finally {
      setReading(false);
    }
  };

  const addPicked = async () => {
    const rows = drafts.drafts.filter((d) => pick.has(d.name)).map((d) => ({
      name: d.name, category: d.category, description: d.description, keywords: d.keywords, link: d.link, active: true,
    }));
    if (!rows.length) return;
    const { error } = await supabase.from('offerings').insert(rows);
    if (error) return setError(error.message);
    setDrafts(null);
    flash(`${rows.length} ${rows.length === 1 ? 'offering' : 'offerings'} added. Now say who buys each one in step 2.`);
    onOfferingsAdded();
  };

  return (
    <Step n={1} id="step-1" icon={Globe} title="Your company" done={!!(s.website && (s.contact_email || s.contact_phone))}>
      <form onSubmit={save}>
        <div className="form-grid">
          <label className="field"><span>Company name</span><input value={f.company_name} onChange={(e) => setF({ ...f, company_name: e.target.value })} /></label>
          <label className="field"><span>Website</span>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input value={f.website} placeholder="https://yourcompany.com" onChange={(e) => setF({ ...f, website: e.target.value })} />
              <button type="button" className="btn" onClick={readSite} disabled={reading}><Sparkles size={15} /> {reading ? 'Reading…' : 'Read my website'}</button>
            </div>
            <small className="muted">Reads your site and suggests your offerings.</small>
          </label>
          <label className="field"><span>Contact email (shown to clients)</span><input type="email" value={f.contact_email} onChange={(e) => setF({ ...f, contact_email: e.target.value })} /></label>
          <label className="field"><span>Contact phone</span><input value={f.contact_phone} onChange={(e) => setF({ ...f, contact_phone: e.target.value })} /></label>
        </div>
        <div className="row-end" style={{ marginTop: 0 }}><button className="btn primary">Save</button></div>
      </form>

      {drafts && (
        <div className="probe-result">
          <b>Read {drafts.pages?.length ?? 0} pages of your website.</b>
          {drafts.drafts.length === 0 ? (
            <p className="small muted">No new offerings found (or they're already added). Add them yourself in step 2.</p>
          ) : (
            <>
              <p className="small muted" style={{ margin: 0 }}>Tick the ones you sell:</p>
              {drafts.drafts.map((d) => (
                <label key={d.name} className="check" style={{ marginBottom: 4 }}>
                  <input type="checkbox" checked={pick.has(d.name)}
                    onChange={() => setPick((p) => { const n = new Set(p); if (n.has(d.name)) n.delete(d.name); else n.add(d.name); return n; })} />
                  <span><b>{d.name}</b> <span className="small muted">{d.description?.slice(0, 120)}</span></span>
                </label>
              ))}
              <div className="row"><button className="btn primary sm" onClick={addPicked} disabled={!pick.size}><Plus size={14} /> Add {pick.size} to my offerings</button></div>
            </>
          )}
        </div>
      )}
    </Step>
  );
}

// ───────────── Step 2: offerings + who buys them ─────────────
function OfferingsStep({ offerings, reload, setError }) {
  const [draft, setDraft] = useState({});
  const [adding, setAdding] = useState({ name: '', target_customers: '', description: '' });
  const [saving, setSaving] = useState('');

  const saveRow = async (o) => {
    const patch = draft[o.id];
    if (!patch) return;
    setSaving(o.id);
    const { error } = await supabase.from('offerings').update(patch).eq('id', o.id);
    setSaving('');
    if (error) return setError(error.message);
    setDraft((d) => { const n = { ...d }; delete n[o.id]; return n; });
    reload();
  };

  const add = async (e) => {
    e.preventDefault();
    if (!adding.name.trim()) return;
    const { error } = await supabase.from('offerings').insert({ ...adding, name: adding.name.trim(), active: true });
    if (error) return setError(error.message);
    setAdding({ name: '', target_customers: '', description: '' });
    reload();
  };

  const val = (o, k) => draft[o.id]?.[k] ?? o[k] ?? '';
  const set = (o, k, v) => setDraft((d) => ({ ...d, [o.id]: { ...(d[o.id] ?? {}), [k]: v } }));
  const active = offerings.filter((o) => o.active !== false);

  return (
    <Step n={2} id="step-2" icon={Boxes} title="What you sell, and who buys it" done={active.length > 0 && active.every((o) => o.target_customers)}>
      <p className="small muted" style={{ marginTop: 0 }}>
        <b>Who buys it</b> decides which organisations are searched, e.g. <i>CBSE schools, engineering colleges, hospitals, real estate developers</i>.
        Separate with commas. Full details (price, use cases) are on the <Link className="link" to="/offerings">Offerings</Link> page.
      </p>
      <div className="table-scroll">
        <table className="otable setup-table">
          <thead><tr><th>Offering</th><th>Who buys it</th><th>On</th><th></th></tr></thead>
          <tbody>
            {offerings.map((o) => (
              <tr key={o.id} className={o.active === false ? 'muted' : ''}>
                <td><input value={val(o, 'name')} onChange={(e) => set(o, 'name', e.target.value)} /></td>
                <td>
                  <input value={val(o, 'target_customers')} placeholder={customersOf(o).join(', ')} onChange={(e) => set(o, 'target_customers', e.target.value)} />
                </td>
                <td><input type="checkbox" checked={val(o, 'active') !== false} onChange={(e) => set(o, 'active', e.target.checked)} title="Search for this offering" /></td>
                <td>{draft[o.id] && <button className="btn sm primary" onClick={() => saveRow(o)} disabled={saving === o.id}>{saving === o.id ? 'Saving…' : 'Save'}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form className="add-row" onSubmit={add}>
        <input value={adding.name} placeholder="New offering, e.g. VR science lab" onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
        <input value={adding.target_customers} placeholder="Who buys it, e.g. CBSE schools, colleges" onChange={(e) => setAdding({ ...adding, target_customers: e.target.value })} />
        <button className="btn" disabled={!adding.name.trim()}><Plus size={15} /> Add</button>
      </form>
    </Step>
  );
}

// ───────────── Step 3: where ─────────────
function WhereStep({ s, saveSettings, flash }) {
  const [cities, setCities] = useState(s.target_cities ?? '');
  const [rule, setRule] = useState(s.require_contact !== false);
  const save = async (e) => {
    e.preventDefault();
    if (await saveSettings({ target_cities: cities.trim(), require_contact: rule })) flash('Saved. Now start finding clients in step 4.');
  };
  return (
    <Step n={3} id="step-3" icon={MapPin} title="Where you sell" done={!!s.target_cities}>
      <form onSubmit={save}>
        <label className="field"><span>Cities or states (comma between)</span>
          <input value={cities} placeholder="e.g. Jaipur, Delhi, Bengaluru, Kerala" onChange={(e) => setCities(e.target.value)} />
          <small className="muted">Up to 8. Each kind of client is searched in each place. A city gives the most focused results; a state (e.g. Kerala) searches the whole state.</small>
        </label>
        <label className="check">
          <input type="checkbox" checked={rule} onChange={(e) => setRule(e.target.checked)} />
          <span><b>Only keep results with a way to contact them</b> (an email or a phone number). Recommended.</span>
        </label>
        <div className="row-end" style={{ marginTop: 0 }}><button className="btn primary">Save</button></div>
      </form>
    </Step>
  );
}

// ───────────── Step 4: create searches and start ─────────────
function StartStep({ s, offerings, searches, saveSettings, reload, setError, flash }) {
  const plan = useMemo(() => planSearches(offerings, s.target_cities), [offerings, s.target_cities]);
  const [busy, setBusy] = useState('');
  const [first, setFirst] = useState(null);
  const autoCount = searches.filter((x) => x.auto).length;

  const start = async () => {
    if (!plan.searches.length) return;
    setBusy('Creating searches…');
    setError('');
    setFirst(null);
    try {
      // rebuild only the searches Get started made; your own searches on Find clients stay as they are
      const del = await supabase.from('prospect_searches').delete().eq('auto', true);
      if (del.error) throw new Error(del.error.message.includes('auto') ? 'Run supabase/migrations/018_contact_rule_setup.sql in Supabase first.' : del.error.message);
      const rows = plan.searches.map(({ offering_name, ...r }) => r); // eslint-disable-line no-unused-vars
      const { data, error } = await supabase.from('prospect_searches').insert(rows).select();
      if (error) throw new Error(error.message);
      await saveSettings({ auto_sources: true, setup_done: true });

      setBusy('Updating news and tender searches from your offerings…');
      await invokeFn('finder', { action: 'sync' }).catch(() => null);

      setBusy(`Running the first search now: ${rows[0].query} in ${rows[0].city}…`);
      const r = await invokeFn('finder', { action: 'prospect_run', search_id: data[0].id }).catch((e) => ({ error: e.message }));
      setFirst({ search: rows[0], ...r });
      flash(`${rows.length} searches created. One runs on every automatic check (every 3 hours), and each repeats weekly for new organisations.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
      reload();
    }
  };

  return (
    <Step n={4} id="step-4" icon={Radar} title="Start finding clients" done={autoCount > 0}>
      {!offerings.length || !plan.cities.length ? (
        <p className="small muted" style={{ margin: 0 }}>Finish steps 2 and 3 first: the searches are built from who buys your offerings and your cities.</p>
      ) : (
        <>
          <p className="small" style={{ marginTop: 0 }}>
            These <b>{plan.searches.length}</b> searches will run on OpenStreetMap (free). Each saves only real organisations with an email or phone,
            reads their own website for an official email, and checks the email works.
            {autoCount > 0 && <> They replace the {autoCount} searches made here before.</>}
          </p>
          <div className="chips plan-chips">
            {plan.searches.map((x) => <span key={`${x.query}|${x.city}`} className="chip static" title={x.offering_name}>{x.query} · {x.city}</span>)}
          </div>
          {plan.skipped.length > 0 && (
            <p className="small muted">
              Not on OpenStreetMap: {plan.skipped.join(', ')}. Search these on <Link className="link" to="/find-clients">Find clients</Link> with a free Serper key (Google Maps).
            </p>
          )}
          <p className="small muted">Also running automatically: news, tenders and platforms from <Link className="link" to="/sources">Sources</Link>, every 3 hours.</p>
          <div className="row">
            <button className="btn primary" onClick={start} disabled={!!busy || !plan.searches.length}>
              <Rocket size={16} /> {busy ? 'Working…' : autoCount ? 'Rebuild searches and run' : 'Start finding clients'}
            </button>
            {busy && <span className="small muted">{busy}</span>}
          </div>
        </>
      )}
      {first && (
        <div className="probe-result">
          {first.error
            ? <div className="error" style={{ margin: 0 }}>First search: {first.error}</div>
            : <>
                <b>First search, {first.search.query} in {first.search.city}:</b>
                <span className="small">
                  {first.found} found on the map · {first.saved} new saved with contact details · {first.verified} with a working email
                  {first.no_contact ? ` · ${first.no_contact} skipped (no email or phone)` : ''}
                </span>
                <Link className="btn sm" to="/opportunities">See them in Opportunities <ArrowRight size={14} /></Link>
              </>}
        </div>
      )}
    </Step>
  );
}

// ───────────── Step 5: Autopilot ─────────────
function AutopilotStep({ s, saveSettings, flash }) {
  const [f, setF] = useState({
    sender_name: s.sender_name ?? '', sender_email: s.sender_email ?? '', autopilot_test_email: s.autopilot_test_email ?? '', autopilot_on: !!s.autopilot_on,
  });
  const save = async (e) => {
    e.preventDefault();
    if (f.autopilot_on && !f.sender_email.trim()) return flash('Add the sender email first (it must be verified in Brevo).');
    if (await saveSettings(f)) flash(f.autopilot_on ? 'Autopilot is on. It works Mon–Sat, 9:30–18:30 India time.' : 'Saved.');
  };
  return (
    <Step n={5} id="step-5" icon={Bot} title="Let the bot contact them (Autopilot)" done={!!s.autopilot_on}>
      <form onSubmit={save}>
        <p className="small muted" style={{ marginTop: 0 }}>
          The bot emails every new match with a working email, answers replies, books calls and moves interested people to Leads.
          Organisations with only a phone number wait for you on Opportunities (or download them as CSV and call).
        </p>
        <div className="form-grid">
          <label className="field"><span>Send emails as (name)</span><input value={f.sender_name} placeholder="PlinkMind" onChange={(e) => setF({ ...f, sender_name: e.target.value })} /></label>
          <label className="field"><span>Sender email (verified in Brevo)</span><input type="email" value={f.sender_email} placeholder="sales@yourcompany.com" onChange={(e) => setF({ ...f, sender_email: e.target.value })} /></label>
          <label className="field" style={{ gridColumn: '1 / -1' }}><span>Test mode: send every bot email to me instead</span>
            <input type="email" value={f.autopilot_test_email} placeholder="you@yourcompany.com — leave empty to email real clients" onChange={(e) => setF({ ...f, autopilot_test_email: e.target.value })} />
            <small className="muted">Recommended for the first few days, so you see exactly what clients will get.</small>
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={f.autopilot_on} onChange={(e) => setF({ ...f, autopilot_on: e.target.checked })} />
          <span><b>Autopilot ON</b></span>
        </label>
        <div className="row-end" style={{ marginTop: 0 }}>
          <Link className="btn ghost" to="/knowledge">All Autopilot settings</Link>
          <button className="btn primary">Save</button>
        </div>
      </form>
    </Step>
  );
}
