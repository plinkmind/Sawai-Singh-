import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import CrudPage, { Field } from '../components/CrudPage';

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

function BotSettings() {
  const [s, setS] = useState(null);
  const [saved, setSaved] = useState('');

  useEffect(() => {
    supabase.from('bot_settings').select('*').eq('id', 1).maybeSingle().then(({ data }) => setS(data ?? { id: 1 }));
  }, []);

  const save = async (e) => {
    e.preventDefault();
    const { error } = await supabase.from('bot_settings').upsert({ ...s, id: 1, updated_at: new Date().toISOString() });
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
      <div className="row-end">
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
