import { useEffect, useMemo, useState } from 'react';
import { Lightbulb, ClipboardCheck, Check, Trophy, Send } from 'lucide-react';
import { supabase, inr } from '../lib/supabase';

const RANGES = [
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' },
];

// where a visitor came from (the ?ref= on a link to your chat or website)
const REF_LABEL = {
  opp: 'Autopilot emails',
  direct: 'Website / direct / search',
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
  { key: 'sources', label: 'Sources: which ones brought leads (scoreboard above); turn off the ones that bring nothing' },
  { key: 'chatbot', label: 'Chatbot: chats, contacts left, calls booked; add FAQs for what it couldn\'t answer (Health Monitor)' },
  { key: 'emails', label: 'Emails: open, click and reply rate (Email performance); where replies drop' },
  { key: 'leads', label: 'Leads: every new lead called within 24 hours; next step written on each' },
  { key: 'pipeline', label: 'Pipeline: meetings → proposals → won; the most common objection and its answer' },
];

const weekStart = (d = new Date()) => {
  const x = new Date(d);
  const day = (x.getDay() + 6) % 7; // Monday = 0
  x.setDate(x.getDate() - day);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
const fmtWeek = (s) => new Date(`${s}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });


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

  // Agent Epsilon: automatic hints from the numbers
  const hints = useMemo(() => {
    if (!data) return [];
    const out = [];
    const v = n(t.visitors), l = n(t.leads), d = n(t.demos), w = n(t.won), c = n(t.chats);
    if (v >= 50 && l / v < 0.02) out.push('Fewer than 2% of visitors become leads. Put the chat on more pages of your website, and let the AI model lead the chat (Bot knowledge) so visitors get answers first.');
    if (c >= 10 && l / c < 0.3) out.push('Many chats end without contact details. Add FAQs for the questions visitors ask most (Bot knowledge; the Health Monitor lists the ones the bot couldn\'t answer).');
    if (l >= 10 && d / l < 0.15) out.push('Leads are not booking meetings. Call every new lead within 24 hours, and offer more call times in Bot knowledge → Call hours.');
    if (d >= 5 && w === 0) out.push('Meetings are happening but none have closed yet. Note the most common objection on each lead and answer it in your proposal and FAQs.');
    if (!out.length && v + l === 0) out.push('No visitors or leads in this period yet. Add the chat to your website (Settings → Website widget) and start the agents (Automation).');
    if (!out.length) out.push('No obvious drop-off in this period. Keep the current plan and review again next Monday.');
    return out;
  }, [data, t]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Insights</h1>
          <p className="muted">How visitors and opportunities become leads, meetings and sales — and what to improve next.</p>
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
                { label: 'Meetings booked', value: n(t.demos) },
                { label: 'Won', value: n(t.won) },
              ]} />
              <p className="small muted" style={{ marginBottom: 0 }}>
                Also: {n(t.chats)} people chatted with the bot. Visitors = people who opened a page with your chat on it.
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
                  <thead><tr><th>Source</th><th>Visitors</th><th>Chatted</th><th>Leads</th><th>Meetings</th><th>Lead rate</th></tr></thead>
                  <tbody>
                    {data.by_ref.map((r) => (
                      <tr key={r.ref}>
                        <td><b>{refLabel(r.ref)}</b></td>
                        <td>{n(r.visitors)}</td><td>{n(r.chats)}</td>
                        <td>{n(r.leads)}</td><td>{n(r.demos)}</td><td>{pct(n(r.leads), n(r.visitors))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div>
            <div className="card">
              <h2 className="card-title">New leads by source</h2>
              {(data.leads_by_source ?? []).length === 0 ? <p className="small muted">No new leads in this period.</p> : (
                <div className="table-scroll"><table className="otable">
                  <thead><tr><th>Source</th><th>Leads</th><th>Meetings</th><th>Won</th><th>Won value</th></tr></thead>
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
