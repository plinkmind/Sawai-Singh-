import { useEffect, useState } from 'react';
import { Bot, KeyRound, FlaskConical, Mail, Play, CheckCircle2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { Field } from './CrudPage';

// invoke an edge function and turn errors into readable text
export async function invokeFn(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch { /* keep message */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

const KEYS = [
  'autopilot_on', 'autopilot_min_score', 'autopilot_min_fit', 'autopilot_daily_limit', 'followup_days', 'max_followups',
  'autopilot_test_email', 'bot_signature', 'ai_base_url', 'ai_model', 'reply_domain',
  'ai_match', 'meeting_link_base', 'weekly_report', 'stale_days',
  'hot_alerts', 'reengage_days', 'wa_outreach_on', 'wa_outreach_template', 'wa_outreach_lang', 'wa_daily_limit',
];

// columns that can't be empty: an emptied box goes back to the default
const REQUIRED = { wa_outreach_lang: 'en', wa_daily_limit: 20, reengage_days: 0 };

const smartFields = [
  { key: 'ai_match', label: 'AI double-checks every new match (removes job posts, news and other non-buyers)', type: 'checkbox' },
  { key: 'weekly_report', label: 'Email me a weekly report every Monday, with a backup of all leads', type: 'checkbox' },
  { key: 'meeting_link_base', label: 'Video call link for booked calls', placeholder: 'https://meet.jit.si/',
    help: 'Free Jitsi link (no account). Leave empty for phone calls only. Clients also get a calendar invite.' },
  { key: 'stale_days', label: 'Remind me when a lead has had no activity for (days)', type: 'number' },
  { key: 'hot_alerts', label: 'Alert me the moment a client opens the bot\'s email (a good time to call)', type: 'checkbox' },
  { key: 'reengage_days', label: 'Write once more to clients who never replied, after (days)', type: 'number',
    help: 'One fresh, short email. 45 is a good start. 0 = never.' },
];

const waFields = [
  { key: 'wa_outreach_on', label: 'WhatsApp the clients who have only a phone number, or never answered the emails', type: 'checkbox' },
  { key: 'wa_outreach_template', label: 'Approved WhatsApp template name', placeholder: 'plinkmind_intro',
    help: 'Create it in Meta WhatsApp Manager → Message templates (category Marketing). Its text must use {{1}} for the name and {{2}} for the topic.' },
  { key: 'wa_outreach_lang', label: 'Template language code', placeholder: 'en' },
  { key: 'wa_daily_limit', label: 'Max WhatsApp messages per day', type: 'number', help: 'Start with 20. Each number gets one message only.' },
];

const mainFields = [
  { key: 'autopilot_on', label: 'Autopilot ON — the bot emails matching opportunities by itself and answers their replies', type: 'checkbox' },
  { key: 'autopilot_min_score', label: 'Contact opportunities from match %', type: 'number', help: 'Only opportunities with a published email are contacted. 50 is a good start.' },
  { key: 'autopilot_min_fit', label: 'AI buyer check: email only if the AI rates the buyer fit at least (%)', type: 'number',
    help: 'Before each first email the AI checks that they are a real buyer (not a competitor, a job post, news or a portal). 40 is a good start; 0 turns the check off. Needs the AI connected below.' },
  { key: 'autopilot_daily_limit', label: 'Max bot emails per day', type: 'number', help: 'First emails + follow-ups. Start with 20 to protect your email reputation.' },
  { key: 'followup_days', label: 'First follow-up after (days without reply)', type: 'number', help: 'Later follow-ups go 4 and 7 days after that (days 3, 7 and 14 with the default 3).' },
  { key: 'max_followups', label: 'Follow-ups before moving to Waste (max 3)', type: 'number', help: '3 = three different reminders, then Waste a week after the last. A late reply still reopens the conversation.' },
  { key: 'bot_signature', label: 'Bot signs emails as', placeholder: 'PlinkMind Sales Assistant' },
  { key: 'autopilot_test_email', label: 'Test mode: send every bot email to this address instead', type: 'email', placeholder: 'you@yourcompany.com',
    help: 'Leave empty to send to real clients. In test mode the subject shows who it was meant for.' },
];

const aiFields = [
  { key: 'ai_base_url', label: 'AI address (OpenAI-compatible)', placeholder: 'https://your-tunnel.trycloudflare.com/v1',
    help: 'Ollama via a tunnel, or Groq / OpenRouter / Gemini. Empty = simple rules, no AI.' },
  { key: 'ai_model', label: 'Model name', placeholder: 'llama3.1:8b' },
];

export default function AutopilotSettings() {
  const [s, setS] = useState(null);
  const [key, setKey] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const [aiTest, setAiTest] = useState(null);
  const [setup, setSetup] = useState(null); // my_setup(): is the AI included, how much of it is used today
  const [ownAi, setOwnAi] = useState(false);

  const load = () => supabase.from('bot_settings').select('*').eq('id', 1).maybeSingle().then(({ data }) => {
    setS(data ?? {});
    supabase.rpc('my_setup').then((r) => setSetup(r.data ?? null));
  });
  useEffect(() => { load(); }, []);
  // opened from a link to /knowledge#autopilot → scroll to this card
  const ready = !!s;
  useEffect(() => {
    if (ready && window.location.hash === '#autopilot') document.getElementById('autopilot')?.scrollIntoView({ behavior: 'smooth' });
  }, [ready]);
  const set = (k, v) => setS((p) => ({ ...p, [k]: v }));

  const save = async (e) => {
    e?.preventDefault();
    setBusy('save');
    setMsg('');
    const patch = Object.fromEntries(KEYS.map((k) => [k, s[k] === '' ? (k in REQUIRED ? REQUIRED[k] : null) : s[k]]));
    const { error } = await supabase.from('bot_settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', 1);
    if (error) {
      setMsg(/wa_outreach|reengage|hot_alerts|wa_daily/.test(error.message) ? 'Run supabase/migrations/034_reach_more.sql in Supabase first.'
        : error.message.includes('autopilot') ? 'Run supabase/migrations/010_autopilot.sql in Supabase first.' : error.message);
      setBusy('');
      return false;
    }
    try {
      if (key.trim()) {
        await invokeFn('autopilot', { action: 'save_ai_key', key: key.trim() });
        setKey('');
      }
      setMsg('Saved ✓');
      load();
      return true;
    } catch (err) {
      setMsg(`Settings saved, but the AI key wasn't: ${err.message}. Is the "autopilot" function deployed?`);
      return false;
    } finally {
      setBusy('');
    }
  };

  const removeKey = async () => {
    try { await invokeFn('autopilot', { action: 'save_ai_key', key: '' }); setMsg('AI key removed.'); load(); } catch (err) { setMsg(err.message); }
  };

  const testAI = async () => {
    if (!(await save())) return;
    setBusy('ai');
    setAiTest(null);
    try { setAiTest(await invokeFn('autopilot', { action: 'test_ai' })); } catch (err) { setAiTest({ error: err.message }); } finally { setBusy(''); }
  };

  const connectTracking = async () => {
    if (!(await save())) return;
    setBusy('tracking');
    try { await invokeFn('autopilot', { action: 'connect_tracking' }); setMsg('Open tracking is on ✓'); load(); } catch (err) { setMsg(err.message); } finally { setBusy(''); }
  };

  const connect = async () => {
    if (!(await save())) return;
    setBusy('connect');
    try { const r = await invokeFn('autopilot', { action: 'connect_replies' }); setMsg(`Replies connected for ${r.domain} ✓`); load(); } catch (err) { setMsg(err.message); } finally { setBusy(''); }
  };

  const runNow = async () => {
    if (!(await save())) return;
    setBusy('run');
    try {
      const r = await invokeFn('autopilot', { action: 'run' });
      if (r.off) setMsg(r.message);
      else setMsg(`Bot emailed ${r.emailed}, follow-ups ${r.followups}, moved to Waste ${r.wasted}, without email ${r.no_email}.` +
        `${r.working_hours ? '' : ' First emails only go out Mon–Sat 9:30–18:30.'}${r.errors?.length ? ` Problem: ${r.errors[0]}` : ''}`);
    } catch (err) { setMsg(err.message); } finally { setBusy(''); }
  };

  if (!s) return null;
  const included = setup?.ai === 'shared';
  const mode = s.ai_base_url && s.ai_model ? `AI: ${s.ai_model}` : included ? 'AI included' : 'Simple rules (no AI)';

  return (
    <form className="card autopilot" id="autopilot" onSubmit={save}>
      <div className="ap-head">
        <h2 className="card-title"><Bot size={18} className="inline-icon" /> Autopilot — AI sales bot</h2>
        <span className={`tag ${s.autopilot_on ? 'on-tag' : ''}`}>{s.autopilot_on ? 'ON' : 'OFF'}</span>
        <span className="tag muted-tag">{mode}</span>
        {s.autopilot_test_email && <span className="tag warn-tag">Test mode</span>}
      </div>
      <p className="small muted" style={{ marginTop: 0 }}>
        Every 15 minutes the bot emails new opportunities above your match % (only those with a published email), answers their replies,
        offers call times and books the call. Interested people go to <b>Leads</b> with their contact details and you get an alert;
        &quot;no&quot; or no reply goes to <b>Waste</b>.
      </p>
      <div className="form-grid">
        {mainFields.map((f) => <Field key={f.key} field={f} value={s[f.key]} onChange={set} />)}
      </div>

      <h3 className="ap-sub">{included ? 'AI' : 'AI model (optional, free with Ollama)'}</h3>
      {included && (
        <p className="small">
          <CheckCircle2 size={13} className="inline-icon green-text" /> <b>AI is included</b>, there is nothing to set up. Used today: {setup.ai_used} of {setup.ai_limit} requests.{' '}
          {!ownAi && <button type="button" className="link-btn" onClick={() => setOwnAi(true)}>Use my own AI key instead</button>}
        </p>
      )}
      {(!included || ownAi) && <div className="form-grid">
        {aiFields.map((f) => <Field key={f.key} field={f} value={s[f.key]} onChange={set} />)}
        <label className="field">
          <span><KeyRound size={13} className="inline-icon" /> AI key (only for Groq / OpenRouter / Gemini)</span>
          <input type="password" autoComplete="new-password" value={key} onChange={(e) => setKey(e.target.value)}
            placeholder={s.ai_has_key ? '•••••••• key saved — leave empty to keep it' : 'Not needed for Ollama'} />
          {s.ai_has_key && <small><button type="button" className="link-btn" onClick={removeKey}>Remove saved key</button></small>}
        </label>
      </div>}
      {aiTest && (
        <div className={aiTest.error ? 'error' : 'ap-test'}>
          {aiTest.error ? `AI test failed: ${aiTest.error}` : (
            <>
              <div className="small"><CheckCircle2 size={13} className="inline-icon green-text" /> AI answered in {aiTest.seconds}s · {aiTest.used}</div>
              <div className="small muted">Client: “{aiTest.sample_reply_from_client}” → understood as <b>{aiTest.understood_as}</b></div>
              <pre className="ap-reply">{aiTest.bot_would_answer}</pre>
            </>
          )}
        </div>
      )}

      <h3 className="ap-sub">Receive replies automatically</h3>
      <div className="form-grid">
        <Field field={{ key: 'reply_domain', label: 'Reply address domain', placeholder: 'reply.yourcompany.com',
          help: 'Add the 2 MX records for it (docs/AUTOPILOT.md, step 4), Save, then click Connect replies. Without this, paste replies in AI Conversations.' }}
          value={s.reply_domain} onChange={set} />
        <div className="field">
          <span>Status</span>
          <div className="small">{s.inbound_connected
            ? <span className="green-text"><CheckCircle2 size={13} className="inline-icon" /> Connected — replies reach the bot by themselves</span>
            : setup?.replies === 'shared' ? <span className="green-text"><CheckCircle2 size={13} className="inline-icon" /> Included — replies reach the bot by themselves</span>
            : <span className="muted">Not connected — replies come to your sender inbox; paste them in the Inbox</span>}</div>
        </div>
      </div>

      <h3 className="ap-sub">WhatsApp outreach</h3>
      <p className="small muted">Uses the WhatsApp number connected in Channels. When the client answers, the WhatsApp bot takes over and they become a lead.</p>
      <div className="form-grid">
        {waFields.map((f) => <Field key={f.key} field={f} value={s[f.key]} onChange={set} />)}
      </div>

      <h3 className="ap-sub">Smart features</h3>
      <div className="form-grid">
        {smartFields.map((f) => <Field key={f.key} field={f} value={s[f.key]} onChange={set} />)}
        <div className="field">
          <span>Email open tracking</span>
          <div className="small">{s.tracking_connected
            ? <>
                <span className="green-text"><CheckCircle2 size={13} className="inline-icon" /> On — "Email opened" shows on opportunities</span>{' '}
                <button type="button" className="btn sm" onClick={connectTracking} disabled={!!busy} title="Gives Brevo the latest webhook address">{busy === 'tracking' ? 'Reconnecting…' : 'Reconnect'}</button>
              </>
            : <button type="button" className="btn sm" onClick={connectTracking} disabled={!!busy}>{busy === 'tracking' ? 'Turning on…' : 'Turn on open tracking'}</button>}</div>
        </div>
      </div>

      <div className="row-end">
        {msg && <span className="small muted">{msg}</span>}
        <button type="button" className="btn" onClick={testAI} disabled={!!busy || !(s.ai_base_url || included)}><FlaskConical size={15} /> {busy === 'ai' ? 'Testing…' : 'Test AI'}</button>
        <button type="button" className="btn" onClick={connect} disabled={!!busy}><Mail size={15} /> {busy === 'connect' ? 'Connecting…' : 'Connect replies'}</button>
        <button type="button" className="btn" onClick={runNow} disabled={!!busy}><Play size={15} /> {busy === 'run' ? 'Running…' : 'Run bot now'}</button>
        <button className="btn primary" disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save autopilot'}</button>
      </div>
    </form>
  );
}
