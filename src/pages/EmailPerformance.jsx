import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Send, Eye, MessageSquareReply, CalendarCheck, AlertTriangle, Lightbulb, Download } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { datedFilename, downloadCsv } from '../lib/csv';
import { emailHints, pct } from '../lib/emailStats';

const RANGES = [
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' },
  { days: 365, label: 'Last 12 months' },
];
const STEP_LABEL = { first: 'First email', followup: 'Follow-ups', reply: 'Bot replies', manual: 'Sent by the team' };
const KIND_LABEL = { requirement: 'Tenders & posts', prospect: 'Organisations (organisation lists)' };

const n = (v) => Number(v ?? 0);

function DailyChart({ rows, days }) {
  const series = useMemo(() => {
    const map = Object.fromEntries(rows.map((r) => [r.day, r]));
    const span = Math.min(days, 90);
    return Array.from({ length: span }, (_, i) => {
      const d = new Date(Date.now() - (span - 1 - i) * 86400000);
      const key = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      return { day: key, sent: n(map[key]?.sent), opened: n(map[key]?.opened) };
    });
  }, [rows, days]);
  const max = Math.max(1, ...series.map((s) => s.sent));
  const w = 100 / series.length;
  return (
    <div className="email-chart">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="Emails sent and opened per day">
        {series.map((s, i) => (
          <g key={s.day}>
            <rect x={i * w + w * 0.1} width={w * 0.8} y={40 - (s.sent / max) * 38} height={(s.sent / max) * 38} className="bar-sent"><title>{`${s.day}: ${s.sent} sent, ${s.opened} opened`}</title></rect>
            <rect x={i * w + w * 0.1} width={w * 0.8} y={40 - (s.opened / max) * 38} height={(s.opened / max) * 38} className="bar-opened" />
          </g>
        ))}
      </svg>
      <div className="chart-legend small muted">
        <span><i className="sw sent" /> Sent</span><span><i className="sw opened" /> Opened</span>
        <span style={{ marginLeft: 'auto' }}>{series[0]?.day} → {series.at(-1)?.day}</span>
      </div>
    </div>
  );
}

function RateBar({ value }) {
  return <div className="rate"><div className="rate-track"><div className="rate-bar" style={{ width: `${Math.min(100, value)}%` }} /></div><span>{value}%</span></div>;
}

export default function EmailPerformance() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setData(null);
    setError('');
    const since = new Date(Date.now() - days * 86400000).toISOString();
    supabase.rpc('email_performance', { since }).then(({ data: d, error: e }) => {
      if (e) setError(/email_performance/.test(e.message) ? 'Run supabase/migrations/021_email_performance.sql in Supabase → SQL Editor first.' : e.message);
      else setData(d);
    });
  }, [days]);

  const t = data?.totals ?? {};
  const steps = data?.by_step ?? [];
  const hints = data ? emailHints(t, steps, data.tracking) : [];

  const exportCsv = () => downloadCsv(datedFilename('email-performance'), [
    { header: 'Offering', value: (r) => r.offering },
    { header: 'Contacted', value: (r) => r.contacted },
    { header: 'Opened', value: (r) => r.opened },
    { header: 'Open %', value: (r) => pct(r.opened, r.contacted) },
    { header: 'Replied', value: (r) => r.replied },
    { header: 'Reply %', value: (r) => pct(r.replied, r.contacted) },
    { header: 'Calls booked', value: (r) => r.booked },
  ], data?.by_offering ?? []);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Email performance</h1>
          <p className="muted">How the Autopilot's and the team's sales emails do — from sent to call booked.</p>
        </div>
        <div className="row">
          {data?.by_offering?.length > 0 && <button className="btn ghost" onClick={exportCsv}><Download size={16} /> CSV</button>}
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 'auto' }}>
            {RANGES.map((r) => <option key={r.days} value={r.days}>{r.label}</option>)}
          </select>
        </div>
      </div>

      {error && <div className="error">{error}</div>}
      {!data && !error && <p className="muted">Loading…</p>}

      {data && n(t.sent) === 0 && (
        <div className="empty">
          No sales emails in this period yet. Emails sent by the Autopilot or from <Link to="/opportunities">Opportunities</Link> show up here.
        </div>
      )}

      {data && n(t.sent) > 0 && (
        <>
          <div className="stats">
            <div className="card stat"><div className="stat-icon"><Send size={17} /></div><div className="stat-label">Emails sent</div><div className="stat-value">{n(t.sent)}</div><div className="small muted">to {n(t.contacted)} new contacts{n(t.by_team) ? ` · ${t.by_team} by the team` : ''}</div></div>
            <div className="card stat"><div className="stat-icon"><Eye size={17} /></div><div className="stat-label">Opened</div><div className="stat-value">{data.tracking ? `${pct(t.opened, t.sent)}%` : '—'}</div><div className="small muted">{data.tracking ? `${n(t.opened)} emails · ${n(t.clicked)} clicked` : 'tracking off'}</div></div>
            <div className="card stat"><div className="stat-icon"><MessageSquareReply size={17} /></div><div className="stat-label">Replied</div><div className="stat-value">{pct(t.replied, t.contacted)}%</div><div className="small muted">{n(t.replied)} of {n(t.contacted)} contacts</div></div>
            <div className="card stat"><div className="stat-icon"><CalendarCheck size={17} /></div><div className="stat-label">Calls booked</div><div className="stat-value">{n(t.booked)}</div><div className="small muted">{pct(t.booked, t.contacted)}% of contacts</div></div>
          </div>

          <div className="two-col">
            <div className="card">
              <h2 className="card-title">Per day</h2>
              <DailyChart rows={data.daily ?? []} days={days} />
            </div>
            <div className="card">
              <h2 className="card-title"><Lightbulb size={16} className="inline-icon" /> What to try</h2>
              <ul className="hints">
                {hints.map((h) => <li key={h.text} className={h.warn ? 'warn-text' : ''}>{h.warn && <AlertTriangle size={13} className="inline-icon" />} {h.text}</li>)}
              </ul>
              {n(t.bounced) > 0 && <p className="small muted" style={{ marginBottom: 0 }}>{n(t.bounced)} bounced ({pct(t.bounced, t.sent)}%). Bounced addresses are moved to Waste automatically.</p>}
            </div>
          </div>

          <div className="card">
            <h2 className="card-title">By step</h2>
            <div className="table-scroll">
              <table className="otable">
                <thead><tr><th>Step</th><th>Sent</th><th>Opened</th><th>Clicked</th><th>Bounced</th></tr></thead>
                <tbody>
                  {steps.map((s) => (
                    <tr key={s.step}>
                      <td>{STEP_LABEL[s.step] ?? s.step}</td>
                      <td>{n(s.sent)}</td>
                      <td>{data.tracking ? <RateBar value={pct(s.opened, s.sent)} /> : '—'}</td>
                      <td>{data.tracking ? `${pct(s.clicked, s.sent)}%` : '—'}</td>
                      <td>{pct(s.bounced, s.sent)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="two-col">
            <div className="card">
              <h2 className="card-title">By offering</h2>
              <div className="table-scroll">
                <table className="otable">
                  <thead><tr><th>Offering</th><th>Contacts</th><th>Reply</th><th>Calls</th></tr></thead>
                  <tbody>
                    {(data.by_offering ?? []).map((r) => (
                      <tr key={r.offering}><td>{r.offering}</td><td>{n(r.contacted)}</td><td><RateBar value={pct(r.replied, r.contacted)} /></td><td>{n(r.booked)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="card">
              <h2 className="card-title">By kind of contact</h2>
              <div className="table-scroll">
                <table className="otable">
                  <thead><tr><th>Found as</th><th>Contacts</th><th>Reply</th><th>Calls</th></tr></thead>
                  <tbody>
                    {(data.by_kind ?? []).map((r) => (
                      <tr key={r.kind}><td>{KIND_LABEL[r.kind] ?? r.kind}</td><td>{n(r.contacted)}</td><td><RateBar value={pct(r.replied, r.contacted)} /></td><td>{n(r.booked)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {data.tracking && (data.subjects ?? []).length > 0 && (
            <div className="card">
              <h2 className="card-title">Subject lines that get opened</h2>
              <p className="small muted" style={{ marginTop: -6 }}>First emails only, subjects used at least 3 times.</p>
              <div className="table-scroll">
                <table className="otable">
                  <thead><tr><th>Subject</th><th>Sent</th><th>Opened</th></tr></thead>
                  <tbody>
                    {data.subjects.map((s) => <tr key={s.subject}><td>{s.subject}</td><td>{n(s.sent)}</td><td><RateBar value={n(s.open_rate)} /></td></tr>)}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
