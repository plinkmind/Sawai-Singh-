import { useEffect, useMemo, useState } from 'react';
import { Lightbulb, FlaskConical, ClipboardCheck, Check, Trophy, Send } from 'lucide-react';
import { supabase, inr } from '../lib/supabase';
import { AB_TEST_ON, headlineVariants } from '../marketing/schoolsContent';

const RANGES = [
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' },
];

const REF_LABEL = {
  'seq-a': 'Outreach · Seq A (principals)',
  'seq-b': 'Outreach · Seq B (coordinators)',
  'seq-c': 'Outreach · Seq C (school groups)',
  dm: 'LinkedIn DMs',
  community: 'Community posts',
  opp: 'Opportunity Finder emails',
  direct: 'Direct / website / search',
};
const refLabel = (r) => REF_LABEL[r] ?? r;

// Which sources bring leads that close + why deals were won or lost
function SalesScoreboard({ days }) {
  const [rows, setRows] = useState(null);
  const [closed, setClosed] = useState([]);
  const [err, setErr] = useState('');
  useEffect(() => {
    const since = new Date(Date.now() - days * 86400000).toISOString();
    supabase.rpc('source_scoreboard', { since }).then(({ data, error }) => {
      if (error) setErr(error.message.includes('source_scoreboard') ? 'Run supabase/migrations/013_advanced.sql in Supabase first.' : error.message);
      else setRows(data ?? []);
    });
    supabase.from('leads').select('id, name, organization, stage, close_reason, deal_value, updated_at').in('stage', ['won', 'lost'])
      .gte('updated_at', since).order('updated_at', { ascending: false }).limit(30).then(({ data }) => setClosed(data ?? []));
  }, [days]);
  if (err) return <div className="card"><h2 className="card-title">Source scoreboard</h2><p className="small muted">{err}</p></div>;
  return (
    <>
      <div className="card">
        <h2 className="card-title"><Trophy size={16} className="inline-icon" /> Source scoreboard</h2>
        <p className="small muted" style={{ marginTop: -6 }}>Which platforms bring opportunities that turn into leads and sales. Drop the ones that bring nothing.</p>
        {!rows ? <p className="small muted">Loading…</p> : rows.length === 0 ? <p className="small muted">No opportunities in this period yet.</p> : (
          <div className="table-scroll">
            <table className="otable">
              <thead><tr><th>Source</th><th>Found</th><th>Contacted</th><th>Leads</th><th>Won</th><th>Lead rate</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.source}>
                    <td><b>{r.source}</b></td><td>{n(r.found)}</td><td>{n(r.contacted)}</td><td>{n(r.leads)}</td>
                    <td>{n(r.won)}{n(r.won_value) ? ` · ${inr(r.won_value)}` : ''}</td><td>{pct(n(r.leads), n(r.found))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="card">
        <h2 className="card-title">Why deals were won or lost</h2>
        {closed.length === 0 ? <p className="small muted">No deals closed in this period. When you move a lead to Won or Lost, write the reason — it shows here.</p> : (
          <ul className="hints">
            {closed.map((l) => (
              <li key={l.id}>
                <span className={`tag ${l.stage === 'won' ? 'on-tag' : 'danger-tag'}`}>{l.stage === 'won' ? 'Won' : 'Lost'}</span>{' '}
                <b>{l.name || l.organization || 'Lead'}</b>{n(l.deal_value) ? ` · ${inr(l.deal_value)}` : ''}: {l.close_reason || <span className="muted">no reason written</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function ReportButton() {
  const [msg, setMsg] = useState('');
  const send = async () => {
    setMsg('Sending…');
    const { data, error } = await supabase.functions.invoke('notify', { body: { action: 'weekly' } });
    let m = data?.error;
    if (error) { try { m = (await error.context?.json?.())?.error || error.message; } catch { m = error.message; } }
    setMsg(m ? `Not sent: ${m}` : `Report sent to ${data?.sent_to?.join(', ')} with a backup of ${data?.leads_in_backup} leads.`);
  };
  return (
    <div className="row">
      {msg && <span className="small muted">{msg}</span>}
      <button className="btn ghost" onClick={send} disabled={msg === 'Sending…'}><Send size={15} /> Email weekly report now</button>
    </div>
  );
}

const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(a / b < 0.1 && a ? 1 : 0)}%` : '–');
const n = (v) => Number(v) || 0;

// Weekly review checklist (Agent Epsilon)
const CHECKS = [
  { key: 'landing', label: 'Landing page: visitors, toolkit downloads, download rate' },
  { key: 'chatbot', label: 'Chatbot: chats started, leads captured, demos booked' },
  { key: 'emails', label: 'Emails: open and click rate per email; where clicks drop most' },
  { key: 'linkedin', label: 'LinkedIn: impressions, comments, DMs per post; top 2 hooks' },
  { key: 'outreach', label: 'Outreach: schools contacted, replies, demos booked' },
  { key: 'pipeline', label: 'Pipeline: demos done → proposals → won; most common objection' },
];

const weekStart = (d = new Date()) => {
  const x = new Date(d);
  const day = (x.getDay() + 6) % 7; // Monday = 0
  x.setDate(x.getDate() - day);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
const fmtWeek = (s) => new Date(`${s}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

// Two-proportion z-test: is the best variant really better than the runner-up?
function abVerdict(rows) {
  const MIN_VISITORS = 100;
  const MIN_LEADS = 10;
  if (rows.length < 2) return { tone: 'muted', text: 'Not enough data yet — results appear once visitors arrive.' };
  const ranked = [...rows].sort((a, b) => b.rate - a.rate);
  const [best, next] = ranked;
  const totalLeads = rows.reduce((s, r) => s + r.leads, 0);
  const short = rows.filter((r) => r.visitors < MIN_VISITORS);
  if (short.length || totalLeads < MIN_LEADS) {
    const need = Math.max(0, ...rows.map((r) => MIN_VISITORS - r.visitors));
    return {
      tone: 'muted',
      text: `Keep it running. Each headline needs ${MIN_VISITORS}+ visitors and the test ${MIN_LEADS}+ leads before deciding${need ? ` (about ${need} more visitors on the smallest)` : ''}.`,
    };
  }
  const p = (best.leads + next.leads) / (best.visitors + next.visitors);
  const se = Math.sqrt(p * (1 - p) * (1 / best.visitors + 1 / next.visitors));
  const z = se ? (best.rate - next.rate) / se : 0;
  if (z >= 1.96) {
    return {
      tone: 'good',
      text: `Headline ${best.variant.toUpperCase()} is the likely winner (95% confidence). Put it in hero.headline in schoolsContent.js and set AB_TEST_ON = false.`,
    };
  }
  return { tone: 'muted', text: `Headline ${best.variant.toUpperCase()} is ahead, but not clearly yet. Keep it running.` };
}

function Funnel({ steps }) {
  const top = Math.max(1, steps[0]?.value ?? 1);
  return (
    <div className="funnel">
      {steps.map((s, i) => {
        const prev = steps[i - 1];
        return (
          <div key={s.label} className="funnel-row" title={`${s.label}: ${s.value}${prev ? ` (${pct(s.value, prev.value)} of ${prev.label.toLowerCase()})` : ''}`}>
            <div className="funnel-label">{s.label}</div>
            <div className="funnel-track"><div className="funnel-bar" style={{ width: `${Math.max(s.value ? 1.5 : 0, (s.value / top) * 100)}%` }} /></div>
            <div className="funnel-value">{s.value}</div>
            <div className="funnel-step small muted">{prev ? `${pct(s.value, prev.value)} of previous` : ''}</div>
          </div>
        );
      })}
    </div>
  );
}

function WeeklyReview() {
  const ws = weekStart();
  const [rows, setRows] = useState([]);
  const [cur, setCur] = useState({ week_start: ws, checks: {}, change_next_week: '' });
  const [saved, setSaved] = useState('');

  const load = async () => {
    const { data } = await supabase.from('weekly_reviews').select('*').order('week_start', { ascending: false }).limit(8);
    setRows(data ?? []);
    const mine = (data ?? []).find((r) => r.week_start === ws);
    if (mine) setCur({ ...mine, checks: mine.checks ?? {} });
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (next) => {
    const { data: u } = await supabase.auth.getUser();
    const row = { week_start: ws, checks: next.checks, change_next_week: next.change_next_week || null, updated_by: u?.user?.email ?? null, updated_at: new Date().toISOString() };
    const { error } = await supabase.from('weekly_reviews').upsert(row);
    setSaved(error ? error.message : 'Saved');
    setTimeout(() => setSaved(''), 2000);
    if (!error) load();
  };

  const toggle = (k) => {
    const next = { ...cur, checks: { ...cur.checks, [k]: !cur.checks[k] } };
    setCur(next);
    save(next);
  };

  const done = CHECKS.filter((c) => cur.checks[c.key]).length;
  const past = rows.filter((r) => r.week_start !== ws && r.change_next_week);

  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 className="card-title" style={{ margin: 0 }}><ClipboardCheck size={16} className="inline-icon" /> Weekly review · week of {fmtWeek(ws)}</h2>
        <span className="small muted">{done} of {CHECKS.length} checked {saved && `· ${saved}`}</span>
      </div>
      <p className="small muted">Every Monday, 30 minutes. Look at each area, then write down one change to make this week.</p>
      <div className="checks">
        {CHECKS.map((c) => (
          <label key={c.key} className={`check-row ${cur.checks[c.key] ? 'on' : ''}`}>
            <input type="checkbox" checked={!!cur.checks[c.key]} onChange={() => toggle(c.key)} />
            <span>{c.label}</span>
          </label>
        ))}
      </div>
      <label className="field" style={{ marginTop: 12 }}>
        <span>One change for this week</span>
        <textarea rows={2} value={cur.change_next_week ?? ''} placeholder="e.g. Test headline B as the default; call every new lead within 24 hours"
          onChange={(e) => setCur((p) => ({ ...p, change_next_week: e.target.value }))}
          onBlur={() => save(cur)} />
      </label>
      {past.length > 0 && (
        <>
          <div className="small muted" style={{ fontWeight: 600, marginTop: 6 }}>Earlier changes</div>
          <ul className="list">
            {past.map((r) => (
              <li key={r.week_start}><span>{r.change_next_week}</span><span className="tag muted-tag">{fmtWeek(r.week_start)}</span></li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export default function Insights() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setData(null);
    setError('');
    const since = new Date(Date.now() - days * 86400000).toISOString();
    supabase.rpc('insights', { since }).then(({ data, error }) => {
      if (error) setError(error.message.includes('insights') ? 'Run supabase/migrations/004_insights.sql in Supabase first.' : error.message);
      else setData(data);
    });
  }, [days]);

  const t = data?.totals ?? {};
  const variants = useMemo(() => (data?.by_variant ?? []).map((r) => ({
    ...r, visitors: n(r.visitors), leads: n(r.leads), toolkit: n(r.toolkit), demos: n(r.demos),
    rate: n(r.visitors) ? n(r.leads) / n(r.visitors) : 0,
  })), [data]);
  const verdict = abVerdict(variants);

  // Agent Epsilon: automatic hints from the numbers
  const hints = useMemo(() => {
    if (!data) return [];
    const out = [];
    const v = n(t.visitors), l = n(t.leads), d = n(t.demos), w = n(t.won), c = n(t.chats);
    if (v >= 50 && l / v < 0.02) out.push('Fewer than 2% of visitors become leads. Test a stronger headline (see the A/B test) or move the toolkit form higher on the page.');
    if (c >= 10 && l / c < 0.3) out.push('Many chats end without contact details. Add FAQs for the questions visitors ask most (Bot knowledge), so the bot can answer and then offer a demo.');
    if (l >= 10 && d / l < 0.15) out.push('Leads are not booking demos. Call every new lead within 24 hours, and check email 5 of the nurture sequence.');
    if (d >= 5 && w === 0) out.push('Demos are happening but none have closed yet. Note the most common objection in each lead and answer it in your proposal and FAQs.');
    for (const s of data.outreach ?? []) {
      if (n(s.contacted) >= 20 && n(s.replied) / n(s.contacted) < 0.05) {
        out.push(`Sequence ${s.sequence} has under 5% replies from ${s.contacted} people. Try a new first line (variants are in the growth doc) and make the personal hooks more specific.`);
      }
      if (n(s.contacted) >= 10 && n(s.opted_out) / n(s.contacted) > 0.1) {
        out.push(`More than 10% of Sequence ${s.sequence} prospects opted out. Check that you are reaching the right role and that step 1 leads with something useful.`);
      }
    }
    if (!out.length && v + l === 0) out.push('No visitors or leads in this period yet. Share /schools in your LinkedIn posts and outreach to start the data flowing.');
    if (!out.length) out.push('No obvious drop-off in this period. Keep the current plan and review again next Monday.');
    return out;
  }, [data, t]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Insights</h1>
          <p className="muted">How visitors become leads, demos and sales — and what to improve next.</p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <ReportButton />
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 'auto' }}>
            {RANGES.map((r) => <option key={r.days} value={r.days}>{r.label}</option>)}
          </select>
        </div>
      </div>

      <SalesScoreboard days={days} />

      {error && <div className="error">{error}</div>}
      {!data && !error && <p className="muted">Loading…</p>}

      {data && (
        <>
          <div className="two-col">
            <div className="card">
              <h2 className="card-title">Funnel</h2>
              <Funnel steps={[
                { label: 'Visitors', value: n(t.visitors) },
                { label: 'Leads', value: n(t.leads) },
                { label: 'Demos booked', value: n(t.demos) },
                { label: 'Won', value: n(t.won) },
              ]} />
              <p className="small muted" style={{ marginBottom: 0 }}>
                Also: {n(t.chats)} people chatted with the bot · {n(t.toolkit)} downloaded the toolkit. Visitors = people who opened /schools, the article or the chat.
              </p>
            </div>
            <div className="card">
              <h2 className="card-title"><Lightbulb size={16} className="inline-icon" /> What to fix next</h2>
              <ul className="hints">{hints.map((h) => <li key={h}>{h}</li>)}</ul>
            </div>
          </div>

          <div className="card">
            <h2 className="card-title">Where leads come from</h2>
            {(data.by_ref ?? []).length === 0 ? <p className="small muted">No visitors in this period yet.</p> : (
              <div className="table-scroll">
                <table className="otable">
                  <thead><tr><th>Source</th><th>Visitors</th><th>Chatted</th><th>Toolkit</th><th>Leads</th><th>Demos</th><th>Lead rate</th></tr></thead>
                  <tbody>
                    {data.by_ref.map((r) => (
                      <tr key={r.ref}>
                        <td><b>{refLabel(r.ref)}</b></td>
                        <td>{n(r.visitors)}</td><td>{n(r.chats)}</td><td>{n(r.toolkit)}</td>
                        <td>{n(r.leads)}</td><td>{n(r.demos)}</td><td>{pct(n(r.leads), n(r.visitors))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card">
            <h2 className="card-title"><FlaskConical size={16} className="inline-icon" /> Landing headline A/B test {AB_TEST_ON ? <span className="tag green-tag">Running</span> : <span className="tag muted-tag">Off</span>}</h2>
            <div className="table-scroll">
              <table className="otable">
                <thead><tr><th>Headline</th><th>Visitors</th><th>Toolkit</th><th>Leads</th><th>Demos</th><th>Lead rate</th></tr></thead>
                <tbody>
                  {Object.entries(headlineVariants).map(([k, text]) => {
                    const r = variants.find((x) => x.variant === k) ?? { visitors: 0, toolkit: 0, leads: 0, demos: 0 };
                    return (
                      <tr key={k}>
                        <td><b>{k.toUpperCase()}</b> <span className="muted">“{text}”</span></td>
                        <td>{r.visitors}</td><td>{r.toolkit}</td><td>{r.leads}</td><td>{r.demos}</td><td>{pct(r.leads, r.visitors)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className={`verdict ${verdict.tone}`}>{verdict.tone === 'good' && <Check size={15} />} {verdict.text}</div>
          </div>

          <div className="two-col">
            <div className="card">
              <h2 className="card-title">Outreach sequences</h2>
              <div className="table-scroll"><table className="otable">
                <thead><tr><th>Sequence</th><th>Messages</th><th>People</th><th>Replied</th><th>Reply rate</th><th>Opted out</th></tr></thead>
                <tbody>
                  {(data.outreach ?? []).map((s) => (
                    <tr key={s.sequence}>
                      <td><b>Seq {s.sequence}</b></td><td>{n(s.sent)}</td><td>{n(s.contacted)}</td><td>{n(s.replied)}</td>
                      <td>{pct(n(s.replied), n(s.contacted))}</td><td>{n(s.opted_out)}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </div>
            <div className="card">
              <h2 className="card-title">New leads by source</h2>
              {(data.leads_by_source ?? []).length === 0 ? <p className="small muted">No new leads in this period.</p> : (
                <div className="table-scroll"><table className="otable">
                  <thead><tr><th>Source</th><th>Leads</th><th>Demos</th><th>Won</th><th>Won value</th></tr></thead>
                  <tbody>
                    {data.leads_by_source.map((s) => (
                      <tr key={s.source}><td><b>{s.source}</b></td><td>{n(s.leads)}</td><td>{n(s.demos)}</td><td>{n(s.won)}</td><td>{inr(s.won_value)}</td></tr>
                    ))}
                  </tbody>
                </table></div>
              )}
            </div>
          </div>

          <WeeklyReview />
        </>
      )}
    </div>
  );
}
