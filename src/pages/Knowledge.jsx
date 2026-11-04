import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import CrudPage, { Field } from '../components/CrudPage';
import AutopilotSettings from '../components/AutopilotSettings';
import ChannelsSettings from '../components/ChannelsSettings';

const settingsFields = [
  { key: 'company_name', label: 'Company name' },
  { key: 'about', label: 'About the company', type: 'textarea', rows: 4 },
  { key: 'tone', label: 'Tone of voice', type: 'textarea', rows: 2 },
  { key: 'greeting', label: 'First message to visitors', type: 'textarea', rows: 2 },
  { key: 'handoff_message', label: 'Message when handing to a human', type: 'textarea', rows: 2 },
  { key: 'contact_phone', label: 'Contact phone' },
  { key: 'contact_email', label: 'Contact email', type: 'email' },
  { key: 'website', label: 'Website', type: 'url' },
];

const alertFields = [
  { key: 'sender_name', label: 'Send emails as (name)', placeholder: 'PlinkMind' },
  { key: 'sender_email', label: 'Sender email (verified in Brevo)', type: 'email', placeholder: 'sales@plinkmind.world' },
  { key: 'alert_emails', label: 'Team emails for call alerts', placeholder: 'you@plinkmind.world, sales@plinkmind.world', help: 'Comma separated. They get an email when a call is booked and 30 minutes before it.' },
  { key: 'call_hours', label: 'Call times the chatbot offers (India time)', placeholder: '11:00,15:00,17:00', help: 'Mon–Sat. The bot offers the next 3 free times, at least 2 hours ahead.' },
  { key: 'finder_min_score', label: 'Opportunity Finder: minimum match %', type: 'number', help: 'Lower = more results, more noise. 35 is a good start.' },
  { key: 'auto_lead_score', label: 'Add to Leads automatically from match %', type: 'number', help: 'Opportunities matching at least this much become leads by themselves. 70 is a good start; 0 turns it off.' },
  { key: 'daily_email_limit', label: 'Max opportunity emails per day', type: 'number', help: 'Brevo free allows 300/day. Keeping it lower protects your email reputation.' },
];

function BotSettings() {
  const [s, setS] = useState(null);
  const [saved, setSaved] = useState('');
  const [test, setTest] = useState('');

  const sendTest = async () => {
    setTest('Sending…');
    const { data, error } = await supabase.functions.invoke('notify', { body: { action: 'test_email' } });
    let msg = data?.error || '';
    if (error) { try { msg = (await error.context?.json?.())?.error || error.message; } catch { msg = error.message; } }
    setTest(msg ? `Not sent: ${msg}` : `Test email sent to ${data?.sent_to?.join(', ')}`);
  };

  useEffect(() => {
    supabase.from('bot_settings').select('*').eq('id', 1).maybeSingle().then(({ data }) => setS(data ?? { id: 1 }));
  }, []);

  const save = async (e) => {
    e.preventDefault();
    // save only this form's fields, so the Autopilot card's settings are never overwritten
    const own = Object.fromEntries([...settingsFields, ...alertFields].filter((f) => s[f.key] !== undefined).map((f) => [f.key, s[f.key]]));
    const { error } = await supabase.from('bot_settings').upsert({ ...own, id: 1, updated_at: new Date().toISOString() });
    setSaved(error ? error.message : 'Saved ✓');
    setTimeout(() => setSaved(''), 2500);
  };

  if (!s) return <p className="muted">Loading…</p>;
  return (
    <form className="card" onSubmit={save}>
      <h2 className="card-title">Bot personality & company info</h2>
      <div className="form-grid">
        {settingsFields.map((f) => (
          <Field key={f.key} field={f} value={s[f.key]} onChange={(k, v) => setS((p) => ({ ...p, [k]: v }))} />
        ))}
      </div>
      <h2 className="card-title" style={{ marginTop: 8 }}>Email, calls & alerts</h2>
      <div className="form-grid">
        {alertFields.map((f) => (
          <Field key={f.key} field={f} value={s[f.key]} onChange={(k, v) => setS((p) => ({ ...p, [k]: v }))} />
        ))}
      </div>
      <div className="row-end">
        {test && <span className="small muted">{test}</span>}
        <button type="button" className="btn" onClick={sendTest}>Send test alert email</button>
        {saved && <span className="muted">{saved}</span>}
        <button className="btn primary">Save settings</button>
      </div>
    </form>
  );
}

export default function Knowledge() {
  return (
    <>
      <div className="page" style={{ paddingBottom: 0 }}>
        <div className="page-head">
          <div>
            <h1>Bot knowledge</h1>
            <p className="muted">How the chatbot talks, and the answers it should give to common questions.</p>
          </div>
        </div>
        <AutopilotSettings />
        <ChannelsSettings />
        <BotSettings />
      </div>
      <CrudPage
        table="faqs"
        title="FAQs"
        subtitle="Questions clients often ask — the bot answers these exactly."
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
    </>
  );
}
