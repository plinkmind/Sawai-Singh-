// The two agents that work for YOU rather than on prospects:
//   Sales Manager — reviews the pipeline and the other agents; its list is shown here
//   Assistant     — sends one summary a day on WhatsApp (and email); set up here
// Both write to agent_reports (026_manager_assistant.sql). The rules they follow are in
// supabase/functions/notify/briefing.ts.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList, MessageCircle, RefreshCw, Send, Loader2, AlertTriangle, CheckCircle2, ChevronDown, ArrowRight } from 'lucide-react';
import { supabase, timeAgo } from '../lib/supabase';
import { useTeam } from '../lib/team';
import { invokeFn } from './AutopilotSettings';

const kick = () => invokeFn('orchestrator', { action: 'kick' }).catch(() => {});

// found → emailed → replied → interested → meetings, so the weakest step is easy to see
function Funnel({ f }) {
  const steps = [['Found', f.found], ['With email', f.withEmail], ['Emailed', f.emailed], ['Replied', f.replied], ['Interested', f.leads], ['Meetings', f.meetings]];
  return (
    <div className="mgr-funnel" aria-label="Sales funnel, last 30 days">
      {steps.map(([label, n]) => <div key={label}><b>{n ?? 0}</b><span className="small muted">{label}</span></div>)}
      {(f.notBuyer > 0 || f.badContact > 0) && (
        <p className="small muted">Last 30 days. Not emailed: {f.notBuyer} judged not a buyer by the AI, {f.badContact} with only a portal or department email.</p>
      )}
    </div>
  );
}

export default function ManagerAssistant() {
  const { isAdmin, org } = useTeam();
  const [manager, setManager] = useState(null);
  const [brief, setBrief] = useState(null);
  const [s, setS] = useState(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const running = org?.agents_state === 'running';

  const load = useCallback(async () => {
    const last = (agent) => supabase.from('agent_reports').select('*').eq('agent', agent).order('created_at', { ascending: false }).limit(1).maybeSingle();
    const [m, b, st] = await Promise.all([last('sales_manager'), last('assistant'), supabase.from('bot_settings').select('*').eq('id', 1).maybeSingle()]);
    if (m.error) { setMissing(true); return; }
    setManager(m.data ?? null);
    setBrief(b.data ?? null);
    setS((cur) => cur ?? st.data ?? {});
  }, []);
  useEffect(() => {
    load();
    const ch = supabase.channel('manager-assistant')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'agent_reports' }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load]);

  if (missing) {
    return <div className="owarn small"><AlertTriangle size={14} /> The Sales Manager and the Assistant need one database update: run <code>supabase/migrations/026_manager_assistant.sql</code> in Supabase, then redeploy the notify and orchestrator functions.</div>;
  }
  if (!s) return null;

  const set = (k, v) => setS((p) => ({ ...p, [k]: v }));
  const act = async (label, fn) => {
    setBusy(label); setError(''); setMsg('');
    try { await fn(); } catch (e) { setError(e.message); }
    setBusy('');
    load();
  };
  const reviewNow = () => act('review', async () => {
    const { error: e } = await supabase.rpc('request_agent_task', { p_kind: 'manage', p_payload: {} });
    if (e) throw new Error(e.message);
    await kick();
    setMsg('The Sales Manager is reviewing now. The list updates in a moment.');
  });
  const save = () => act('save', async () => {
    const time = /^\d{2}:\d{2}/.test(s.brief_time ?? '') ? s.brief_time.slice(0, 5) : '18:30';
    const { error: e } = await supabase.from('bot_settings').update({
      brief_on: !!s.brief_on, brief_whatsapp_to: (s.brief_whatsapp_to ?? '').trim() || null, brief_time: time,
      brief_template: (s.brief_template ?? '').trim() || null, brief_template_lang: (s.brief_template_lang ?? '').trim() || 'en', brief_email: s.brief_email !== false,
    }).eq('id', 1);
    if (e) throw new Error(e.message);
    setMsg(s.brief_on ? `Saved. The summary is sent every day at ${time} (India time) while the agents are running.` : 'Saved. The daily summary is off.');
  });
  const sendNow = () => act('send', async () => {
    const r = await invokeFn('notify', { action: 'brief_now' });
    setMsg(r.whatsapp === 'sent' ? `Sent on WhatsApp${r.emailed ? ' and by email' : ''}.` : `${r.emailed ? 'Sent by email. ' : ''}WhatsApp: ${r.whatsapp}`);
  });

  const items = manager?.items ?? [];
  const advice = manager?.data?.advice;
  const paused = manager?.data?.paused ?? [];
  const flagged = manager?.data?.flagged ?? [];
  const delivered = brief?.data?.whatsapp;

  return (
    <div className="two-col team-agents">
      <section className="card">
        <div className="card-head">
          <h2><ClipboardList size={18} /> Sales Manager’s list</h2>
          {isAdmin && running && <button className="btn sm" onClick={reviewNow} disabled={!!busy}><RefreshCw size={14} className={busy === 'review' ? 'spin' : ''} /> Review now</button>}
        </div>
        {!manager ? (
          <p className="small muted">{running ? 'The first review runs within a few minutes.' : 'Start the automation and the Sales Manager reviews your pipeline every 4 hours: what needs you today, and what the results teach.'}</p>
        ) : (
          <>
            <p className="small muted" style={{ marginTop: -8 }}>Reviewed {timeAgo(manager.created_at)} · {manager.title}</p>
            {items.length === 0 && <p className="small"><CheckCircle2 size={14} className="inline-icon" /> Nothing needs you right now.</p>}
            <ul className="mgr-list">
              {items.map((i) => (
                <li key={i.kind} className={i.level}>
                  <span className="mgr-dot" aria-hidden="true" />
                  <div><b>{i.title}</b><span className="small muted">{i.detail}</span></div>
                  <Link className="link small" to={i.link}>Open <ArrowRight size={12} /></Link>
                  <span className="sr-only">{i.level === 'high' ? 'Urgent' : 'Worth a look'}</span>
                </li>
              ))}
            </ul>
            {manager?.data?.funnel && <Funnel f={manager.data.funnel} />}
            {advice && <p className="small"><b>Suggestion:</b> set the minimum match to {advice.to}% (now {advice.from}%), because {advice.why}. Change it in <Link className="link" to="/settings/knowledge">Settings → Bot knowledge</Link>.</p>}
            {paused.length > 0 && <p className="small muted">Paused {paused.length} automatic {paused.length === 1 ? 'search' : 'searches'} whose results were all rejected: {paused.slice(0, 3).map((p) => p.name.replace(/^Auto · /, '')).join('; ')}{paused.length > 3 ? '…' : ''}. Turn them back on in <Link className="link" to="/automation">Sources</Link>.</p>}
            {flagged.length > 0 && <p className="small muted">Your own {flagged.length === 1 ? 'source' : 'sources'} with only rejected results (left on, your call): {flagged.map((p) => p.name).join('; ')}.</p>}
          </>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2><MessageCircle size={18} /> Daily summary on WhatsApp</h2>
          {isAdmin && (
            <label className="switch"><input type="checkbox" checked={!!s.brief_on} onChange={(e) => set('brief_on', e.target.checked)} aria-label="Daily summary" /><span>{s.brief_on ? 'On' : 'Off'}</span></label>
          )}
        </div>
        <p className="small muted" style={{ marginTop: -8 }}>Once a day the Assistant sends you what happened: opportunities found, new leads, emails sent, meetings booked, tomorrow’s meetings and the Manager’s list.</p>
        {isAdmin ? (
          <>
            <div className="form-grid">
              <label className="field"><span>Your WhatsApp number</span>
                <input value={s.brief_whatsapp_to ?? ''} placeholder="+91 98290 12345" inputMode="tel" onChange={(e) => set('brief_whatsapp_to', e.target.value)} />
              </label>
              <label className="field"><span>Send at (India time)</span>
                <input type="time" value={(s.brief_time ?? '18:30').slice(0, 5)} onChange={(e) => set('brief_time', e.target.value)} />
              </label>
            </div>
            <label className="check"><input type="checkbox" checked={s.brief_email !== false} onChange={(e) => set('brief_email', e.target.checked)} /><span>Also email it to the alert addresses</span></label>
            {!(s.has_secret?.wa_token && s.wa_phone_number_id) && (
              <div className="owarn small"><AlertTriangle size={14} /> WhatsApp is not connected yet. Connect your WhatsApp Business number in <Link className="link" to="/settings/knowledge">Settings → Bot knowledge → Channels</Link>. Until then the summary comes by email and is shown here.</div>
            )}
            <details className="src-more">
              <summary><ChevronDown size={14} className="fold-arrow" /> Make delivery reliable (WhatsApp template)</summary>
              <p className="small muted">WhatsApp only lets a business send a free message within 24 hours of your last message to it. So either send “hi” to your business number once a day, or create a template once and it always arrives:</p>
              <ol className="steps">
                <li>WhatsApp Manager → Message templates → Create. Category <b>Utility</b>, language English.</li>
                <li>Body: <code>Your PlinkMind daily summary: {'{{1}}'}</code> (exactly one <code>{'{{1}}'}</code>).</li>
                <li>When it is approved, write its name below. The summary is then sent on one line.</li>
              </ol>
              <div className="form-grid">
                <label className="field"><span>Template name</span><input value={s.brief_template ?? ''} placeholder="daily_summary" onChange={(e) => set('brief_template', e.target.value)} /></label>
                <label className="field"><span>Template language code</span><input value={s.brief_template_lang ?? 'en'} placeholder="en" onChange={(e) => set('brief_template_lang', e.target.value)} /></label>
              </div>
            </details>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn primary" onClick={save} disabled={!!busy}>{busy === 'save' ? <Loader2 size={15} className="spin" /> : null} Save</button>
              <button className="btn" onClick={sendNow} disabled={!!busy}>{busy === 'send' ? <Loader2 size={15} className="spin" /> : <Send size={15} />} Send now</button>
            </div>
          </>
        ) : <p className="small muted">An admin sets where and when it is sent.</p>}
        {error && <div className="error" style={{ marginTop: 10 }}>{error}</div>}
        {msg && <div className="onotice" style={{ marginTop: 10 }}>{msg}</div>}
        {brief && (
          <details className="src-more" open={!isAdmin}>
            <summary><ChevronDown size={14} className="fold-arrow" /> Last summary · {timeAgo(brief.created_at)} · {delivered === 'sent' ? 'delivered on WhatsApp' : brief.data?.emailed ? 'sent by email' : 'not delivered'}</summary>
            {delivered && delivered !== 'sent' && <p className="small muted">{delivered}</p>}
            <pre className="brief-text">{String(brief.body ?? '').replace(/\*/g, '')}</pre>
          </details>
        )}
      </section>
    </div>
  );
}
