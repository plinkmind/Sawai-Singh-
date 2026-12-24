// Business profile: the whole setup on one page.
//
//   1. Connect your website      → the AI reads it and learns what you sell, to whom, where
//   2. Tell the AI what you sell → your offerings (filled in from the website; correct them here)
//   3. Connect Brevo             → emails go out from the company's own address (customer companies only)
//   4. Automation                → the agents find people asking for it, qualify them and talk to them.
//                                  In a new company it starts by itself once 1–3 are done (037_shared_ai.sql).
//
// Where you sell is one optional choice (local / a country / worldwide), suggested from
// the website. No city is needed for the agents to start finding buyers.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Globe, Boxes, Rocket, RefreshCw, Loader2, Plus, CheckCircle2, AlertTriangle, Play, Pause, Square, MapPin, Search, Trash2, Mail } from 'lucide-react';
import { supabase, timeAgo, fmtDateTime } from '../lib/supabase';
import { useTeam } from '../lib/team';
import { invokeFn } from '../components/AutopilotSettings';
import { buyerSearches, customersOf } from '../finder/setupPlan';
import { stateText } from '../lib/agents';

const HOUR = 3600000;
const rpc = async (name, args) => {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
};
// hands out due tasks straight away instead of waiting for the next 2-minute schedule
const kick = () => invokeFn('orchestrator', { action: 'kick' }).catch(() => {});

const MARKETS = [
  { key: 'local', label: 'My local market', text: 'Chosen cities, plus tenders from the whole country' },
  { key: 'country', label: 'One country', text: 'Buyers anywhere in the country' },
  { key: 'worldwide', label: 'Worldwide', text: 'Buyers in any country' },
];

function Step({ n, icon: Icon, title, done, children }) {
  return (
    <section className={`card step ${done ? 'done' : ''}`}>
      <div className="step-head">
        <span className="step-num">{done ? <CheckCircle2 size={18} /> : n}</span>
        <h2 className="card-title" style={{ margin: 0 }}><Icon size={16} className="inline-icon" /> {title}</h2>
      </div>
      <div className="step-body">{children}</div>
    </section>
  );
}

const chips = (list) => (list?.length
  ? <div className="chips">{list.slice(0, 10).map((x) => <span key={typeof x === 'string' ? x : x.name} className="chip static">{typeof x === 'string' ? x : x.name}</span>)}</div>
  : <span className="muted small">Not found on the website</span>);

export default function BusinessProfile() {
  const { org, isOwner, reload: reloadTeam } = useTeam();
  const [setup, setSetup] = useState(null); // my_setup(): ai, replies, email, auto_start…
  const [brevo, setBrevo] = useState({ key: '', sender_email: '', sender_name: '' });
  const [editBrevo, setEditBrevo] = useState(false);
  const [s, setS] = useState(null);
  const [offerings, setOfferings] = useState([]);
  const [site, setSite] = useState(null);
  const [profile, setProfile] = useState(null);
  const [icp, setIcp] = useState(null);
  const [agents, setAgents] = useState([]);
  const [autoSearches, setAutoSearches] = useState(0);
  const [url, setUrl] = useState('');
  const [market, setMarket] = useState(null); // { scope, country, cities } while editing
  const [draft, setDraft] = useState({});
  const [adding, setAdding] = useState({ name: '', target_customers: '' });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const flash = (t) => { setNotice(t); setTimeout(() => setNotice(''), 7000); };

  const load = useCallback(async () => {
    const [st, off, w, p, i, a, ps, ms] = await Promise.all([
      supabase.from('bot_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('offerings').select('*').order('created_at'),
      supabase.from('websites').select('*').maybeSingle(),
      supabase.from('business_profiles').select('*').maybeSingle(),
      supabase.from('ideal_customer_profiles').select('*').maybeSingle(),
      supabase.from('agents').select('kind, status, waiting_for, last_error, last_activity_at'),
      supabase.from('prospect_searches').select('id', { count: 'exact', head: true }).eq('auto', true),
      supabase.rpc('my_setup'),
    ]);
    if (st.error) setError(st.error.message);
    const settings = st.data ?? { id: 1 };
    setS(settings);
    setOfferings(off.data ?? []);
    setSite(w.data ?? null);
    setProfile(p.data ?? null);
    setIcp(i.data ?? null);
    setAgents(a.data ?? []);
    setAutoSearches(ps.count ?? 0);
    setSetup(ms.data ?? null);
    setBrevo((cur) => (cur.sender_email || cur.sender_name ? cur : { ...cur, sender_email: settings.sender_email ?? '', sender_name: settings.sender_name ?? '' }));
    setUrl((cur) => cur || w.data?.url || settings.website_url || settings.website || '');
    setMarket((cur) => cur ?? {
      scope: settings.target_market || (String(settings.target_cities ?? '').trim() ? 'local' : 'country'),
      country: settings.target_country || 'India',
      cities: settings.target_cities || '',
    });
  }, []);

  useEffect(() => {
    load();
    const ch = supabase.channel('business-profile')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'websites' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'agents' }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load]);

  const reading = site?.status === 'analysing' || agents.find((a) => a.kind === 'orchestrator')?.status === 'working';
  // while the website is being read, look again every few seconds (offerings appear when it finishes)
  useEffect(() => {
    if (!reading) return undefined;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [reading, load]);

  const act = async (label, fn) => {
    setBusy(label);
    setError('');
    try { await fn(); } catch (e) { setError(e.message); }
    setBusy('');
    await reloadTeam();
    await load();
  };

  // ── step 1
  const readSite = () => act('site', async () => {
    await rpc('request_agent_task', { p_kind: 'analyze_website', p_payload: { url: url.trim() } });
    await kick();
    flash('Reading your website. This takes about a minute; your offerings appear below when it is done.');
  });

  // ── Brevo
  const connectBrevo = (e) => {
    e.preventDefault();
    act('brevo', async () => {
      await saveMarket(); // connecting Brevo may start the automation: it must use the market chosen below
      const r = await invokeFn('autopilot', { action: 'setup_brevo', ...brevo });
      setBrevo((b) => ({ ...b, key: '' }));
      setEditBrevo(false);
      if (r.started) await kick();
      flash(r.started ? 'Brevo is connected and your automation has started. The first opportunities usually appear within a few minutes.' : 'Brevo is connected ✓');
    });
  };

  // ── step 2
  const val = (o, k) => draft[o.id]?.[k] ?? o[k] ?? '';
  const set = (o, k, v) => setDraft((d) => ({ ...d, [o.id]: { ...(d[o.id] ?? {}), [k]: v } }));
  const saveRow = (o) => act(`row-${o.id}`, async () => {
    const { error: e } = await supabase.from('offerings').update(draft[o.id]).eq('id', o.id);
    if (e) throw new Error(e.message);
    setDraft((d) => { const n = { ...d }; delete n[o.id]; return n; });
  });
  const removeRow = (o) => {
    if (!confirm(`Remove "${o.name}" from what you sell? Its searches stop.`)) return;
    act(`row-${o.id}`, async () => {
      const { error: e } = await supabase.from('offerings').update({ active: false }).eq('id', o.id);
      if (e) throw new Error(e.message);
    });
  };
  const addRow = (e) => {
    e.preventDefault();
    if (!adding.name.trim()) return;
    act('add', async () => {
      const { error: err } = await supabase.from('offerings').insert({ name: adding.name.trim(), target_customers: adding.target_customers.trim() || null, active: true });
      if (err) throw new Error(err.message);
      setAdding({ name: '', target_customers: '' });
    });
  };

  const active = offerings.filter((o) => o.active !== false);
  const state = org?.agents_state ?? 'stopped';
  const running = state === 'running';
  const missing = [!site && 'your website', active.length === 0 && 'what you sell', !setup?.email && 'Brevo'].filter(Boolean);
  const willStart = !isOwner && setup?.auto_start && !running && state === 'stopped' && !org?.agents_state_at;

  // ── automation
  const saveMarket = async () => {
    const patch = {
      target_market: market.scope,
      target_country: market.scope === 'worldwide' ? null : (market.country.trim() || 'India'),
      target_cities: market.scope === 'local' ? market.cities.trim() : (s.target_cities ?? null),
      auto_sources: true, setup_done: true, updated_at: new Date().toISOString(),
    };
    const { error: e } = await supabase.from('bot_settings').update(patch).eq('id', 1);
    if (e) throw new Error(e.message.includes('target_') ? 'One database update is missing: run supabase/migrations/025_discovery.sql in Supabase, then try again.' : e.message);
  };
  const applySearches = async () => {
    // buying-intent sources AND organisation lists are rebuilt on the server from the offerings and the
    // market (and again on every hourly run). Searches you added yourself are never touched.
    const r = await invokeFn('finder', { action: 'sync' });
    setAutoSearches(r?.lists?.total ?? autoSearches);
  };
  const start = () => act('start', async () => {
    await saveMarket();
    await applySearches();
    await rpc('set_agents_state', { p_state: 'running' });
    await kick();
    flash('Automation is running. The first opportunities usually appear within a few minutes.');
  });
  const saveOnly = () => act('save', async () => {
    await saveMarket();
    await applySearches();
    flash('Saved. The searches were rebuilt for this market.');
  });
  const setState = (st) => act(st, async () => { await rpc('set_agents_state', { p_state: st }); if (st === 'running') await kick(); });
  const searchNow = () => act('now', async () => {
    await rpc('request_agent_task', { p_kind: 'scan_sources', p_payload: {} });
    await kick();
    flash('Searching now. New opportunities appear on the Opportunities page in a minute or two.');
  });

  if (!s || !market) return <div className="page muted">Loading…</div>;

  const last = s.finder_last_run;
  const lastAge = last?.at ? Date.now() - new Date(last.at).getTime() : Infinity;
  const stale = running && org?.agents_state_at && Date.now() - new Date(org.agents_state_at).getTime() > 30 * 60000 && lastAge > 3 * HOUR;
  const problems = agents.filter((a) => a.last_error);
  const waiting = agents.filter((a) => a.status === 'waiting' && a.waiting_for);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Business profile</h1>
          <p className="muted">{willStart
            ? 'Add your website, what you sell and your Brevo account. Then the AI starts by itself: it finds people asking for what you sell, writes to them and answers their replies.'
            : 'Tell the AI about your business. It finds people asking for what you sell, qualifies them and manages the sales conversations.'}</p>
        </div>
        <span className={`tag ${running ? 'green-tag' : 'muted-tag'}`}>Automation: {stateText(state)}</span>
      </div>
      {error && <div className="error">{error}</div>}
      {notice && <div className="onotice">{notice}</div>}

      <Step n={1} icon={Globe} title="Connect your website" done={!!profile}>
        <p className="small muted" style={{ marginTop: 0 }}>The AI reads your public pages and works out what you sell, who buys it and where. It is read again every week.</p>
        <div className="row" style={{ marginBottom: 10 }}>
          <input style={{ flex: 1, minWidth: 220 }} placeholder="https://yourcompany.com" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Business website" />
          <button className="btn primary" disabled={!!busy || reading || !url.trim()} onClick={readSite}>
            {reading ? <><Loader2 size={16} className="spin" /> Reading…</> : <><RefreshCw size={16} /> {profile ? 'Read again' : 'Read my website'}</>}
          </button>
        </div>
        {site?.status === 'error' && <div className="error"><AlertTriangle size={14} className="inline-icon" /> {site.last_error}</div>}
        {site?.last_crawled_at && (
          <p className="small muted">Last read {fmtDateTime(site.last_crawled_at)} · {site.pages_read} pages
            {profile?.method === 'rules' ? setup?.ai ? ' · basic reading. Press Read again for a fuller profile with AI.' : <> · basic reading. <Link className="link" to="/settings/knowledge#autopilot">Connect an AI model</Link> for a fuller profile and smarter matching.</> : profile?.model ? ` · read with ${profile.model}` : ''}
          </p>
        )}
        {profile && (
          <div className="two-col agent-facts">
            <div>
              <div className="section-title">{profile.company_name || org?.name}</div>
              <p>{profile.description || <span className="muted">No description found on the website.</span>}</p>
              <div className="p-label">Where</div>
              {chips(profile.target_geography)}
            </div>
            <div>
              <div className="section-title">Ideal customer</div>
              <div className="p-label">Kinds of organisation</div>
              {chips(icp?.organisation_types)}
              <div className="p-label">Signs they need you now</div>
              {chips(icp?.buying_signals)}
            </div>
          </div>
        )}
      </Step>

      <Step n={2} icon={Boxes} title="Tell the AI what you sell" done={active.length > 0}>
        <p className="small muted" style={{ marginTop: 0 }}>
          Products, services and packages. Filled in from your website; correct anything that is wrong.
          <b> Words buyers use</b> are what the agents search for (leave empty to use the name). Prices and use cases are on <Link className="link" to="/settings/offerings">Offerings</Link>.
        </p>
        {active.length > 0 && (
          <div className="table-scroll">
            <table className="otable setup-table">
              <thead><tr><th>Offering</th><th>Who buys it</th><th>Words buyers use</th><th></th></tr></thead>
              <tbody>
                {active.map((o) => (
                  <tr key={o.id}>
                    <td><input value={val(o, 'name')} onChange={(e) => set(o, 'name', e.target.value)} aria-label="Offering name" /></td>
                    <td><input value={val(o, 'target_customers')} placeholder={customersOf(o).join(', ') || 'e.g. hospitals, IT companies, retailers'} onChange={(e) => set(o, 'target_customers', e.target.value)} aria-label="Who buys it" /></td>
                    <td><input value={val(o, 'keywords')} placeholder={String(o.name ?? '').toLowerCase()} onChange={(e) => set(o, 'keywords', e.target.value)} aria-label="Words buyers use" /></td>
                    <td className="row" style={{ flexWrap: 'nowrap' }}>
                      {draft[o.id] && <button className="btn sm primary" onClick={() => saveRow(o)} disabled={busy === `row-${o.id}`}>Save</button>}
                      <button className="icon-btn" title="Remove" aria-label={`Remove ${o.name}`} onClick={() => removeRow(o)}><Trash2 size={15} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <form className="add-row" onSubmit={addRow}>
          <input value={adding.name} placeholder="Add an offering, e.g. solar installation, CCTV systems, payroll software" onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
          <input value={adding.target_customers} placeholder="Who buys it (optional), e.g. schools, hospitals" onChange={(e) => setAdding({ ...adding, target_customers: e.target.value })} />
          <button className="btn" disabled={!adding.name.trim() || !!busy}><Plus size={15} /> Add</button>
        </form>
      </Step>

      {!isOwner && (
        <Step n={3} icon={Mail} title="Connect your Brevo account" done={!!setup?.email}>
          <p className="small muted" style={{ marginTop: 0 }}>Emails to clients go out from your own address through Brevo (free: 300 emails a day).</p>
          {setup?.email && !editBrevo ? (
            <div className="row">
              <span className="small"><CheckCircle2 size={14} className="inline-icon green-text" /> {setup.replies === 'gmail' ? 'Gmail is connected' : <>Connected · emails come from <b>{s.sender_email}</b></>}</span>
              {setup.replies !== 'gmail' && <button className="btn sm ghost" onClick={() => setEditBrevo(true)}>Change</button>}
            </div>
          ) : (
            <form onSubmit={connectBrevo}>
              <ol className="small brevo-steps">
                <li>Sign in at <a className="link" href="https://app.brevo.com" target="_blank" rel="noreferrer">app.brevo.com</a> (a free account is enough).</li>
                <li>Open <b>Senders, domains</b>, add the address your emails should come from, and click the link Brevo sends you.</li>
                <li>Open <b>SMTP &amp; API → API keys</b>, create a key, and paste it here.</li>
              </ol>
              <div className="form-grid">
                <label className="field"><span>Send emails from</span><input type="email" required value={brevo.sender_email} placeholder="sales@yourcompany.com" onChange={(e) => setBrevo({ ...brevo, sender_email: e.target.value })} /></label>
                <label className="field"><span>Sender name</span><input value={brevo.sender_name} placeholder="Your company" onChange={(e) => setBrevo({ ...brevo, sender_name: e.target.value })} /></label>
                <label className="field"><span>Brevo API key</span><input type="password" autoComplete="new-password" required value={brevo.key} placeholder="xkeysib-…" onChange={(e) => setBrevo({ ...brevo, key: e.target.value })} /></label>
              </div>
              {willStart && missing.length === 1 && missing[0] === 'Brevo' && (
                <p className="small">Connecting Brevo completes the setup, so <b>automation starts right away</b>: the AI emails up to {s.autopilot_daily_limit ?? 20} matching buyers a day from this address, and follows up. You can pause it any time.</p>
              )}
              <div className="row">
                <button className="btn primary" disabled={!!busy}>{busy === 'brevo' ? <><Loader2 size={16} className="spin" /> Checking with Brevo…</> : <><Mail size={16} /> Connect Brevo</>}</button>
                {editBrevo && <button type="button" className="btn ghost" onClick={() => setEditBrevo(false)}>Cancel</button>}
              </div>
            </form>
          )}
          {setup?.email && !setup.replies && (
            <p className="small muted" style={{ marginBottom: 0 }}>Clients&apos; answers arrive in {s.sender_email || 'your mailbox'}, where the AI can&apos;t read them. To let it answer by itself, connect <Link className="link" to="/settings/knowledge#email">Gmail</Link> or a <Link className="link" to="/settings/knowledge#autopilot">reply domain</Link>.</p>
          )}
        </Step>
      )}

      <Step n={isOwner ? 3 : 4} icon={Rocket} title={willStart ? 'Automation starts by itself' : 'Start automation'} done={running}>
        {willStart && (
          <div className="onotice" role="status">{missing.length
            ? <>Still needed: <b>{missing.join(', ')}</b>. Then the agents start by themselves.</>
            : reading ? 'Reading your website. The agents start as soon as that is done.' : 'Everything is set up. The agents start within two minutes.'}</div>
        )}
        <div className="p-label"><MapPin size={12} className="inline-icon" /> Where do you want to sell? (optional)</div>
        <div className="market-pick" role="radiogroup" aria-label="Target market">
          {MARKETS.map((m) => (
            <label key={m.key} className={market.scope === m.key ? 'on' : ''}>
              <input type="radio" name="market" checked={market.scope === m.key} onChange={() => setMarket({ ...market, scope: m.key })} />
              <span><b>{m.label}</b><span className="small muted">{m.text}</span></span>
            </label>
          ))}
        </div>
        {market.scope !== 'worldwide' && (
          <div className="form-grid" style={{ marginTop: 12 }}>
            <label className="field"><span>Country</span><input value={market.country} placeholder="India" onChange={(e) => setMarket({ ...market, country: e.target.value })} /></label>
            {market.scope === 'local' && (
              <label className="field"><span>Cities</span>
                <input value={market.cities} placeholder="Jaipur, Delhi, Mumbai" onChange={(e) => setMarket({ ...market, cities: e.target.value })} />
                <small className="muted">Used for organisation lists. Leave empty and the main cities of the country are used; buyers are searched in the whole country either way.</small>
              </label>
            )}
          </div>
        )}

        {active.length === 0 ? (
          <p className="small muted">Add at least one offering in step 2 (or read your website in step 1) and the button below becomes active.</p>
        ) : (
          <>
            <div className="p-label" style={{ marginTop: 14 }}><Search size={12} className="inline-icon" /> What the agents will search for</div>
            <p className="small" style={{ margin: '2px 0 8px' }}>
              People asking to buy: <b>tenders, RFPs, requests for quotation and “looking for…” posts</b> for each of these, {market.scope === 'worldwide' ? 'worldwide' : `in ${market.country.trim() || 'India'}`}.
              Matches are saved even without a contact; the contact is looked up afterwards.
            </p>
            <div className="chips plan-chips">
              {buyerSearches(active).map((x) => <span key={`${x.offering_id}|${x.term}`} className="chip static" title={x.offering_name}>{x.term}</span>)}
            </div>
            {market.scope !== 'worldwide' && (
              <p className="small muted">
                Plus organisation lists of each offering&apos;s customers ({active.slice(0, 2).map((o) => o.target_customers?.split(',')[0]?.trim() || o.name).join(', ')}…)
                {market.scope === 'local' && market.cities.trim() ? ` in ${market.cities}` : ` in the main cities of ${market.country.trim() || 'India'}`}:
                business directories (Yellow Pages, Yelp, Yell, Gelbe Seiten…), maps and Apollo, depending on the country and your keys. Built and kept up to date by themselves
                {autoSearches ? <> ({autoSearches} now, <Link className="link" to="/automation/lists">see them</Link>)</> : ''}.
              </p>
            )}
          </>
        )}

        <div className="start-bar">
          {willStart ? (
            <>
              <button className="btn" onClick={() => act('save', async () => { await saveMarket(); flash('Saved.'); })} disabled={!!busy}>Save market</button>
              {!setup?.email && <button className="btn ghost" onClick={start} disabled={!!busy || active.length === 0}>Start searching now, without emails</button>}
            </>
          ) : !running ? (
            <button className="btn primary start-btn" onClick={start} disabled={!!busy || active.length === 0}>
              {busy === 'start' ? <Loader2 size={18} className="spin" /> : <Play size={18} />} {state === 'paused' ? 'Resume automation' : 'Start automation'}
            </button>
          ) : (
            <>
              <span className="run-pill"><span className="pulse" /> Running{last?.at ? ` · last search ${timeAgo(last.at)}` : ' · first search starting'}</span>
              <button className="btn" onClick={searchNow} disabled={!!busy}><Search size={15} /> Search now</button>
              <button className="btn ghost" onClick={saveOnly} disabled={!!busy}>Save changes</button>
              <span className="spacer" />
              <button className="btn ghost" onClick={() => setState('paused')} disabled={!!busy}><Pause size={15} /> Pause</button>
              <button className="btn ghost" onClick={() => setState('stopped')} disabled={!!busy}><Square size={15} /> Stop</button>
            </>
          )}
          {!running && state !== 'stopped' && <button className="btn ghost" onClick={() => setState('stopped')} disabled={!!busy}><Square size={15} /> Stop</button>}
        </div>

        {running && last?.at && (
          <p className="small muted">Last search: {last.added ?? 0} new {last.added === 1 ? 'opportunity' : 'opportunities'} from {last.sources ?? 0} sources
            {last.no_contact ? ` · ${last.no_contact} waiting for a contact` : ''}{last.contacts_found ? ` · ${last.contacts_found} contacts found` : ''}{last.problems ? ` · ${last.problems} sources could not be read` : ''}.
            {' '}<Link className="link" to="/opportunities">Open Opportunities</Link>
          </p>
        )}
        {stale && (
          <div className="owarn small"><AlertTriangle size={14} /> The agents are switched on, but no search has run for {lastAge === Infinity ? 'a while' : timeAgo(last.at).replace(' ago', '')}.
            The 2-minute schedule is probably not reaching the orchestrator. Run <code>select plinkmind_schedule(...)</code> once in the Supabase SQL editor (Setup guide, step 5), then check it with <code>select * from plinkmind_schedule_status();</code>.</div>
        )}
        {problems.map((a) => <div key={a.kind} className="error small"><AlertTriangle size={13} className="inline-icon" /> {a.last_error}</div>)}
        {waiting.map((a) => <div key={a.kind} className="owarn small">{a.waiting_for}</div>)}
        <p className="small muted" style={{ marginBottom: 0 }}>
          {!willStart && <>Emails to prospects are sent only when Autopilot is on: <Link className="link" to="/settings/knowledge#autopilot">Bot knowledge → Autopilot</Link>. </>}
          Each agent’s status and log: <Link className="link" to="/automation/agents">AI agents</Link>.
        </p>
      </Step>
    </div>
  );
}
