// The Health Monitor's latest check, on Automation → Agents and activity.
// What it checks and what it may fix by itself: supabase/functions/notify/health.ts.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Stethoscope, RefreshCw, CheckCircle2, Wrench, ArrowRight, AlertTriangle, MessageSquare, Bot } from 'lucide-react';
import { supabase, timeAgo } from '../lib/supabase';
import { invokeFn } from './AutopilotSettings';

const LEVEL = { problem: 'Problem', warning: 'Warning', info: 'Note' };
const STATE = { ok: 'Working', late: 'Behind', failing: 'Failing', waiting: 'Waiting for you', paused: 'Paused', off: 'Off' };
const LEFT_AT = { ask_name: 'at the name question', ask_contact: 'at the phone/email question', ask_org: 'at the organisation question', ask_time: 'at the call times' };

// Chats this week → talked → left a contact → booked a call
function Funnel({ f }) {
  if (!f || !f.chats) return null;
  const steps = [['Chats', f.chats], ['Kept talking', f.talked], ['Left phone or email', f.contact], ['Booked a call', f.booked]];
  return (
    <div className="health-block">
      <div className="p-label"><MessageSquare size={12} className="inline-icon" /> Chatbot, last 7 days</div>
      <div className="hfunnel">
        {steps.map(([label, n], i) => (
          <div key={label} className="hfunnel-step">
            <b>{n}</b><span className="small muted">{label}</span>
            {i > 0 && <span className="small hfunnel-pct">{steps[0][1] ? Math.round((n / steps[0][1]) * 100) : 0}%</span>}
          </div>
        ))}
      </div>
      <p className="small muted" style={{ margin: '6px 0 0' }}>
        {f.leftTotal ? <>{f.leftTotal} left while booking, most {LEFT_AT[f.topLeft] ?? 'half-way'}. </> : null}
        {f.visitorMsgs ? <>Couldn't answer {f.unknown} of {f.visitorMsgs} messages{f.aiTurns ? `; the AI model wrote ${f.aiTurns} replies` : ''}.</> : null}
      </p>
    </div>
  );
}

function Agents({ list }) {
  if (!list?.length) return null;
  return (
    <div className="health-block">
      <div className="p-label"><Bot size={12} className="inline-icon" /> Agents at work</div>
      <ul className="agent-health">
        {list.map((a) => (
          <li key={a.kind}>
            <span className={`ah-state ${a.state}`}>{STATE[a.state] ?? a.state}</span>
            <b>{a.name}</b>
            <span className="small muted ellipsis" title={a.note}>{a.note || (a.lastRun ? `Last ran ${timeAgo(a.lastRun)}` : 'Not run yet')}</span>
            {a.failed > 0 && a.state !== 'failing' && <span className="small muted">{a.failed} failed today</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function HealthMonitor() {
  const [r, setR] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.from('agent_reports').select('*').eq('agent', 'health_monitor').order('created_at', { ascending: false }).limit(1).maybeSingle();
    setR(e ? null : data ?? null);
  }, []);
  useEffect(() => { load(); }, [load]);

  const checkNow = async () => {
    setBusy(true); setError('');
    try { await invokeFn('notify', { action: 'health_now' }); } catch (e) {
      setError(/unknown action/i.test(e.message) ? 'Redeploy the notify function and run 027_health_cleardata.sql first.' : e.message);
    }
    setBusy(false);
    load();
  };

  if (r === undefined) return null;
  const items = r?.items ?? [];
  const open = items.filter((i) => !i.fixed);
  const fixed = items.filter((i) => i.fixed);
  const score = r?.data?.score;

  return (
    <section className="card health-card">
      <div className="card-head">
        <h2><Stethoscope size={18} /> Health Monitor</h2>
        <div className="row">
          {typeof score === 'number' && <span className={`health-score ${score >= 85 ? 'good' : score >= 60 ? 'fair' : 'bad'}`}>{score}/100</span>}
          <button className="btn sm" onClick={checkNow} disabled={busy}><RefreshCw size={14} className={busy ? 'spin' : ''} /> {busy ? 'Checking…' : 'Check now'}</button>
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      {!r ? (
        <p className="small muted">Checks the whole app every 6 hours (setup, schedule, every agent's work, sources, where the chatbot loses visitors, meetings, email), fixes what is safe to fix by itself and lists the rest here. Press <b>Check now</b> for the first check.</p>
      ) : (
        <>
          <p className="small muted" style={{ marginTop: -8 }}>Checked {timeAgo(r.created_at)} · {r.title}</p>
          {open.length === 0 && <p className="small"><CheckCircle2 size={14} className="inline-icon" /> Nothing needs you.</p>}
          <ul className="mgr-list">
            {open.map((i) => (
              <li key={i.id} className={i.level === 'problem' ? 'high' : i.level}>
                <span className="mgr-dot" aria-hidden="true" />
                <div><b>{i.title}</b><span className="small muted">{i.detail}</span></div>
                <span className="sr-only">{LEVEL[i.level]}</span>
                <Link className="link small" to={i.link}>Open <ArrowRight size={12} /></Link>
              </li>
            ))}
          </ul>
          <Funnel f={r.data?.funnel} />
          <Agents list={r.data?.agents} />
          {fixed.length > 0 && (
            <div className="health-fixed">
              <div className="p-label"><Wrench size={12} className="inline-icon" /> Fixed by itself</div>
              <ul>{fixed.map((i) => <li key={i.id} className="small"><b>{i.title}.</b> {i.fixed}</li>)}</ul>
            </div>
          )}
          <p className="small muted" style={{ marginBottom: 0 }}><AlertTriangle size={12} className="inline-icon" /> It fixes settings and stuck work inside the app only; it never deletes anything or changes code.</p>
        </>
      )}
    </section>
  );
}
