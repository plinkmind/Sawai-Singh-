// Bot knowledge: everything the chatbot and the Autopilot know and do, in five tabs.
//
//   Company        — name, about, website, contact details, the contact rule
//   Chatbot        — greeting, tone, hand-off message, FAQs (the bot answers these exactly)
//   Email & calls  — sender, team alerts, call times, finder thresholds
//   Autopilot      — the AI sales bot (AutopilotSettings)
//   Channels       — Messenger, Instagram, WhatsApp, Google Calendar (ChannelsSettings)
//
// Open a tab directly with /knowledge#company, #chatbot, #email, #autopilot or #channels.
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Building, MessageSquareText, Mail, Bot, MessageCircle } from 'lucide-react';
import { supabase } from '../lib/supabase';
import CrudPage, { Field } from '../components/CrudPage';
import AutopilotSettings from '../components/AutopilotSettings';
import ChannelsSettings, { SecretField } from '../components/ChannelsSettings';
import GmailSettings from '../components/GmailSettings';

const TABS = [
  { key: 'company', label: 'Company', icon: Building, text: 'Who you are. The bot uses this in every chat and email.' },
  { key: 'chatbot', label: 'Chatbot', icon: MessageSquareText, text: 'How the website chatbot greets people, and the exact answers it gives.' },
  { key: 'email', label: 'Email & calls', icon: Mail, text: 'Who emails come from, who gets alerts, and when clients can book calls.' },
  { key: 'autopilot', label: 'Autopilot', icon: Bot, text: 'The AI sales bot that emails new matches, answers replies and books calls.' },
  { key: 'channels', label: 'Channels', icon: MessageCircle, text: 'The same bot on Messenger, Instagram and WhatsApp, and booked calls in Google Calendar.' },
];

const COMPANY_FIELDS = [
  { key: 'company_name', label: 'Company name' },
  { key: 'website', label: 'Website', type: 'url' },
  { key: 'contact_phone', label: 'Contact phone (shown to clients)' },
  { key: 'contact_email', label: 'Contact email (shown to clients)', type: 'email' },
  { key: 'about', label: 'About the company', type: 'textarea', rows: 4, help: 'Two or three sentences. The bot uses it to introduce you.' },
  { key: 'require_contact', label: 'Organisation lists: skip organisations that have no email or phone number', type: 'checkbox',
    help: 'Tenders and requests to buy are always kept; their contact is looked up afterwards.' },
];

const CHATBOT_FIELDS = [
  { key: 'greeting', label: 'First message to visitors', type: 'textarea', rows: 2 },
  { key: 'tone', label: 'Tone of voice', type: 'textarea', rows: 2 },
  { key: 'handoff_message', label: 'Message when handing over to a person', type: 'textarea', rows: 2 },
  { key: 'bot_ai_first', label: 'Let the AI model lead chatbot conversations', type: 'checkbox',
    help: 'With an AI model connected (Autopilot below), the bot answers questions, asks what the visitor needs and steers them to a call. Booking (name, phone, time) always follows fixed steps. Off: the bot uses its fixed menu and asks the AI only when it does not understand.' },
];

const EMAIL_FIELDS = [
  { key: 'signer_name', label: 'Person who signs the emails', placeholder: 'Your name', help: 'Clients reply to a person. Shown as the sender name and in the signature.' },
  { key: 'signer_title', label: 'Their title', placeholder: 'Business Development' },
  { key: 'logo_url', label: 'Logo for emails (image address)', type: 'url', placeholder: 'https://yourcompany.com/logo.png', help: 'A PNG about 200×50 px. Leave empty for no logo.' },
  { key: 'sender_name', label: 'Send emails as (name)', placeholder: 'Your company' },
  { key: 'sender_email', label: 'Sender email for Brevo (not needed with Gmail)', type: 'email', placeholder: 'sales@yourcompany.com' },
  { key: 'alert_emails', label: 'Team emails for alerts', placeholder: 'you@yourcompany.com, sales@yourcompany.com', help: 'Comma separated. They get an email when a call is booked and 30 minutes before it.' },
  { key: 'call_hours', label: 'Call times the bot offers (India time)', placeholder: '11:00,15:00,17:00', help: 'Mon–Sat. The bot offers the next 3 free times, at least 2 hours ahead.' },
  { key: 'daily_email_limit', label: 'Max emails you send by hand per day', type: 'number', help: 'Brevo free allows 300/day. Lower protects your email reputation.' },
  { key: 'finder_min_score', label: 'Opportunity Finder: minimum match %', type: 'number', help: 'Only opportunities at or above this are saved. 55 keeps real buying requests; lower brings back news and noise. The AI check (below) is the best filter.' },
  { key: 'auto_lead_score', label: 'Add to Leads automatically from match %', type: 'number', help: 'Used while Autopilot is off. 70 is a good start; 0 turns it off.' },
];

// one settings form: loads bot_settings and saves only its own fields
function SettingsForm({ fields, extra }) {
  const [s, setS] = useState(null);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    supabase.from('bot_settings').select('*').eq('id', 1).maybeSingle().then(({ data }) => setS(data ?? { id: 1 }));
  }, []);

  const save = async (e) => {
    e.preventDefault();
    const own = Object.fromEntries(fields.filter((f) => s[f.key] !== undefined).map((f) => [f.key, s[f.key]]));
    const { error } = await supabase.from('bot_settings').upsert({ ...own, id: 1, updated_at: new Date().toISOString() });
    setMsg(error ? (error.message.includes('require_contact') ? 'Run supabase/migrations/018_contact_rule_setup.sql first.' : error.message) : 'Saved ✓');
    setTimeout(() => setMsg(''), 3000);
  };

  if (!s) return <p className="muted">Loading…</p>;
  // switches that are on unless turned off
  const value = (f) => (['require_contact', 'bot_ai_first'].includes(f.key) ? s[f.key] !== false : s[f.key]);
  return (
    <form className="card" onSubmit={save}>
      <div className="form-grid">
        {fields.map((f) => (
          <Field key={f.key} field={f} value={value(f)} onChange={(k, v) => setS((p) => ({ ...p, [k]: v }))} />
        ))}
      </div>
      <div className="row-end">
        {extra}
        {msg && <span className="small muted">{msg}</span>}
        <button className="btn primary">Save</button>
      </div>
    </form>
  );
}

function TestAlertButton() {
  const [msg, setMsg] = useState('');
  const send = async () => {
    setMsg('Sending…');
    const { data, error } = await supabase.functions.invoke('notify', { body: { action: 'test_email' } });
    let err = data?.error || '';
    if (error) { try { err = (await error.context?.json?.())?.error || error.message; } catch { err = error.message; } }
    setMsg(err ? `Not sent: ${err}` : `Test email sent to ${data?.sent_to?.join(', ')}`);
  };
  return (
    <>
      {msg && <span className="small muted">{msg}</span>}
      <button type="button" className="btn" onClick={send}>Send test alert email</button>
    </>
  );
}

export default function Knowledge() {
  const { hash } = useLocation();
  const navigate = useNavigate();
  const tab = TABS.find((t) => `#${t.key}` === hash)?.key ?? 'company';
  const current = TABS.find((t) => t.key === tab);
  const open = (key) => navigate({ hash: key }, { replace: true });

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Bot knowledge</h1>
          <p className="muted">What the chatbot and the Autopilot know about you, and how they behave. First time? Start with the <Link className="link" to="/settings">Business profile</Link>.</p>
        </div>
      </div>

      <div className="otabs">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button key={key} className={tab === key ? 'on' : ''} onClick={() => open(key)}>
            <Icon size={14} className="inline-icon" /> {label}
          </button>
        ))}
      </div>
      <p className="small muted tab-intro">{current.text}</p>

      {tab === 'company' && <SettingsForm fields={COMPANY_FIELDS} />}

      {tab === 'chatbot' && (
        <>
          <SettingsForm fields={CHATBOT_FIELDS} />
          <div className="card">
            <CrudPage
              embedded
              table="faqs"
              title="FAQs"
              subtitle="Questions clients often ask. Write them the way a customer would type them; the bot answers with your exact text."
              fields={[
                { key: 'question', label: 'Question', required: true },
                { key: 'answer', label: 'Answer', type: 'textarea', required: true, rows: 4 },
              ]}
              renderCard={(f) => (
                <>
                  <h3>{f.question}</h3>
                  <p className="clamp">{f.answer}</p>
                </>
              )}
            />
          </div>
        </>
      )}

      {tab === 'email' && (
        <>
          <GmailSettings />
          <BrevoKey />
          <SettingsForm fields={EMAIL_FIELDS} extra={<TestAlertButton />} />
        </>
      )}
      {tab === 'autopilot' && <AutopilotSettings />}
      {tab === 'channels' && <ChannelsSettings />}
    </div>
  );
}

// Each company sends through its own Brevo account (its own verified sender and domain).
// Without a key here, the server's BREVO_API_KEY secret is used.
function BrevoKey() {
  const [has, setHas] = useState(false);
  const load = () => supabase.from('bot_settings').select('has_secret').eq('id', 1).maybeSingle()
    .then(({ data }) => setHas(!!data?.has_secret?.brevo_key));
  useEffect(() => { load(); }, []);
  return (
    <div className="card">
      <h2 className="card-title"><Mail size={16} className="inline-icon" /> Email account (Brevo)</h2>
      <p className="small muted" style={{ marginTop: -6 }}>
        Emails to clients, alerts and reports go out through Brevo (free: 300 emails a day). In brevo.com: verify your sender address
        (Senders, domains → Senders), ideally authenticate your domain so emails don&apos;t land in spam, then SMTP &amp; API → API keys → Generate.
      </p>
      <SecretField name="brevo_key" label="Your Brevo API key" has={has} placeholder="xkeysib-…" onSaved={load} />
    </div>
  );
}
