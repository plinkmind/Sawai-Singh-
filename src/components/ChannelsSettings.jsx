import { useEffect, useState } from 'react';
import { MessageCircle, Copy, Check, CheckCircle2, KeyRound, CalendarDays, FlaskConical, Upload } from 'lucide-react';
import { supabase, SUPABASE_URL, timeAgo } from '../lib/supabase';
import { invokeFn } from './AutopilotSettings';
import { useTeam } from '../lib/team';

function CopyField({ label, value, help }) {
  const [ok, setOk] = useState(false);
  return (
    <label className="field">
      <span>{label}</span>
      <div className="copy-field">
        <input readOnly value={value} onFocus={(e) => e.target.select()} />
        <button type="button" className="btn sm" onClick={async () => { try { await navigator.clipboard.writeText(value); setOk(true); setTimeout(() => setOk(false), 1500); } catch { /* blocked */ } }}>
          {ok ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>
      {help && <small className="muted">{help}</small>}
    </label>
  );
}

export function SecretField({ name, label, has, placeholder, onSaved }) {
  const [v, setV] = useState('');
  const [msg, setMsg] = useState('');
  const save = async () => {
    setMsg('Saving…');
    try { await invokeFn('autopilot', { action: 'save_secret', name, value: v.trim() }); setV(''); setMsg(v.trim() ? 'Saved ✓' : 'Removed'); onSaved(); }
    catch (err) { setMsg(err.message); }
  };
  return (
    <label className="field">
      <span><KeyRound size={13} className="inline-icon" /> {label} {has && <span className="tag on-tag">saved</span>}</span>
      <div className="copy-field">
        <input type="password" autoComplete="new-password" value={v} onChange={(e) => setV(e.target.value)} placeholder={has ? '•••••••• saved — paste a new one to replace' : placeholder} />
        <button type="button" className="btn sm" onClick={save} disabled={!v.trim() && !has}>{v.trim() ? 'Save' : has ? 'Remove' : 'Save'}</button>
      </div>
      {msg && <small className="muted">{msg}</small>}
    </label>
  );
}

const CH = [
  { key: 'facebook', label: 'Facebook Messenger' },
  { key: 'instagram', label: 'Instagram DMs' },
  { key: 'whatsapp', label: 'WhatsApp' },
];

export default function ChannelsSettings() {
  const { org } = useTeam();
  const [s, setS] = useState(null);
  const [msg, setMsg] = useState('');
  const [calMsg, setCalMsg] = useState('');

  const load = () => supabase.from('bot_settings').select('*').eq('id', 1).maybeSingle().then(({ data }) => setS(data ?? {}));
  useEffect(() => { load(); }, []);

  const saveFields = async (patch) => {
    setS((p) => ({ ...p, ...patch }));
    const { error } = await supabase.from('bot_settings').update(patch).eq('id', 1);
    setMsg(error ? (error.message.includes('column') ? 'Run supabase/migrations/015_channels.sql in Supabase first.' : error.message) : 'Saved ✓');
    setTimeout(() => setMsg(''), 2500);
  };

  const uploadKey = async (file) => {
    if (!file) return;
    setCalMsg('Saving key…');
    try {
      const text = await file.text();
      await invokeFn('autopilot', { action: 'save_secret', name: 'google_sa', value: text });
      setCalMsg('Key saved ✓ — now share your calendar with the email below.');
      load();
    } catch (err) { setCalMsg(err.message); }
  };
  const testCal = async () => {
    setCalMsg('Testing…');
    try { const r = await invokeFn('autopilot', { action: 'test_calendar' }); setCalMsg(`Works ✓ — a test event was added and removed (${r.service_account}).`); }
    catch (err) { setCalMsg(err.message); }
  };

  if (!s) return null;
  if (s.meta_verify_token === undefined) {
    return <div className="card"><h2 className="card-title">Channels</h2><p className="small muted">Run <code>supabase/migrations/015_channels.sql</code> in Supabase first.</p></div>;
  }
  const has = s.has_secret ?? {};
  const seen = s.channel_seen ?? {};
  const on = s.channels_on ?? {};

  return (
    <div className="card channels" id="channels">
      <h2 className="card-title"><MessageCircle size={18} className="inline-icon" /> Channels — Messenger, Instagram & WhatsApp</h2>
      <p className="small muted" style={{ marginTop: -6 }}>
        People who message your Facebook Page, Instagram business account or WhatsApp number get the same bot as your website:
        answers, buttons, call booking and leads. Step-by-step setup: <b>SETUP-CHANNELS.md</b>.
      </p>

      <div className="ch-status">
        {CH.map((c) => (
          <label key={c.key} className="ch-pill">
            <input type="checkbox" checked={on[c.key] !== false} onChange={(e) => saveFields({ channels_on: { ...on, [c.key]: e.target.checked } })} />
            <b>{c.label}</b>
            <span className="small muted">{seen[c.key] ? `last message ${timeAgo(seen[c.key])}` : 'no messages yet'}</span>
          </label>
        ))}
      </div>

      <h3 className="ap-sub">1. Webhook (paste these in your Meta app)</h3>
      <div className="form-grid">
        <CopyField label="Callback URL" value={`${SUPABASE_URL}/functions/v1/chat${org?.public_key ? `?org=${org.public_key}` : ''}`} help="Meta app → Messenger / Instagram / WhatsApp → Webhooks." />
        <CopyField label="Verify token" value={s.meta_verify_token ?? ''} help="Paste exactly this in the same Meta screen." />
      </div>

      <h3 className="ap-sub">2. Keys (stored on the server only)</h3>
      <div className="form-grid">
        <SecretField name="meta_app_secret" label="Meta App secret" has={has.meta_app_secret} placeholder="App settings → Basic → App secret" onSaved={load} />
        <SecretField name="meta_page_token" label="Page access token (Messenger + Instagram)" has={has.meta_page_token} placeholder="From your Page / system user" onSaved={load} />
        <SecretField name="wa_token" label="WhatsApp access token" has={has.wa_token} placeholder="WhatsApp → API Setup → permanent token" onSaved={load} />
        <label className="field">
          <span>WhatsApp Phone number ID</span>
          <input value={s.wa_phone_number_id ?? ''} placeholder="e.g. 1234567890123" onChange={(e) => setS((p) => ({ ...p, wa_phone_number_id: e.target.value }))}
            onBlur={(e) => saveFields({ wa_phone_number_id: e.target.value.trim() || null })} />
          <small className="muted">WhatsApp → API Setup → "Phone number ID" (not the phone number itself).</small>
        </label>
      </div>

      <h3 className="ap-sub"><CalendarDays size={15} className="inline-icon" /> Google Calendar (booked calls appear in your calendar)</h3>
      <div className="form-grid">
        <label className="field">
          <span>Your Google Calendar ID</span>
          <input value={s.google_calendar_id ?? ''} placeholder="you@gmail.com" onChange={(e) => setS((p) => ({ ...p, google_calendar_id: e.target.value }))}
            onBlur={(e) => saveFields({ google_calendar_id: e.target.value.trim() || null })} />
          <small className="muted">For your main calendar this is your Gmail address.</small>
        </label>
        <label className="field">
          <span><KeyRound size={13} className="inline-icon" /> Google service account key file (.json) {has.google_sa && <span className="tag on-tag">saved</span>}</span>
          <label className="btn sm file-btn"><Upload size={14} /> Choose key file<input type="file" accept=".json,application/json" hidden onChange={(e) => uploadKey(e.target.files?.[0])} /></label>
          {has.google_sa_email && (
            <small>Share your calendar with <CopyInline text={has.google_sa_email} /> → permission <b>"Make changes to events"</b>.</small>
          )}
        </label>
      </div>
      <div className="row-end">
        {calMsg && <span className="small muted">{calMsg}</span>}
        {msg && <span className="small muted">{msg}</span>}
        <button type="button" className="btn" onClick={testCal}><FlaskConical size={15} /> Test Google Calendar</button>
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>
        <CheckCircle2 size={13} className="inline-icon" /> Meta rules: the bot and your team can reply only within 24 hours of the person's last message.
        WhatsApp: 1,000 free replies per month per number, then Meta charges per message.
      </p>
    </div>
  );
}

function CopyInline({ text }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className="link-btn" onClick={async () => { try { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 1500); } catch { /* blocked */ } }}>
      <b>{text}</b> {ok ? '(copied)' : '(copy)'}
    </button>
  );
}
