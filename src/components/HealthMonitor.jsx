// The Health Monitor's latest check, on Automation → Agents and activity.
// What it checks and what it may fix by itself: supabase/functions/notify/health.ts.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Stethoscope, RefreshCw, CheckCircle2, Wrench, ArrowRight, AlertTriangle } from 'lucide-react';
import { supabase, timeAgo } from '../lib/supabase';
import { invokeFn } from './AutopilotSettings';

const LEVEL = { problem: 'Problem', warning: 'Warning', info: 'Note' };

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
        <p className="small muted">Checks the whole app every 6 hours (setup, schedule, agents, sources, chats, meetings, email), fixes what is safe to fix by itself and lists the rest here. Press <b>Check now</b> for the first check.</p>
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
