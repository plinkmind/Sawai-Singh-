import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Printer, RefreshCw, ArrowLeft, Plus, X } from 'lucide-react';
import { supabase, inr } from '../lib/supabase';
import { LOGO_SRC } from '../components/Logo';

// A proposal for one lead: drafted by the AI from your Offerings (or a template), editable here,
// then "Save as PDF" with the browser's print window.
export default function Proposal() {
  const { id } = useParams();
  const [lead, setLead] = useState(null);
  const [data, setData] = useState(null);
  const [doc, setDoc] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const draft = async () => {
    setBusy(true);
    setError('');
    const { data: r, error: err } = await supabase.functions.invoke('autopilot', { body: { action: 'draft_proposal', lead_id: id } });
    let msg = r?.error;
    if (err) { try { msg = (await err.context?.json?.())?.error || err.message; } catch { msg = err.message; } }
    setBusy(false);
    if (msg) return setError(`${msg} Is the "autopilot" function deployed?`);
    setData(r);
    setDoc({
      ...r.draft,
      price: r.offering?.price_range ?? '',
      validity: '30 days',
      number: `PM-${new Date().getFullYear()}-${String(id).slice(0, 4).toUpperCase()}`,
    });
  };

  useEffect(() => {
    supabase.from('leads').select('*').eq('id', id).maybeSingle().then(({ data: l }) => setLead(l));
    draft();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k, v) => setDoc((d) => ({ ...d, [k]: v }));
  const setItem = (k, i, v) => setDoc((d) => ({ ...d, [k]: d[k].map((x, j) => (j === i ? v : x)) }));
  const addItem = (k) => setDoc((d) => ({ ...d, [k]: [...d[k], ''] }));
  const delItem = (k, i) => setDoc((d) => ({ ...d, [k]: d[k].filter((_, j) => j !== i) }));

  const markSent = async () => {
    await supabase.from('leads').update({ stage: 'proposal', next_step: 'Follow up on the proposal', next_step_at: new Date(Date.now() + 3 * 86400000).toISOString(), next_step_alerted: false }).eq('id', id);
    setLead((l) => ({ ...l, stage: 'proposal' }));
  };

  const company = data?.settings?.company_name || 'PlinkMind';
  const today = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <div className="proposal-wrap">
      <div className="proposal-bar no-print">
        <Link className="btn ghost" to="/leads"><ArrowLeft size={16} /> Leads</Link>
        <span className="small muted">Click any text to edit it. Then <b>Save as PDF</b> (choose "Save as PDF" in the print window).</span>
        <button className="btn" onClick={draft} disabled={busy}><RefreshCw size={15} className={busy ? 'spin' : ''} /> {busy ? 'Writing…' : 'Write again'}</button>
        <button className="btn primary" onClick={() => window.print()} disabled={!doc}><Printer size={15} /> Save as PDF</button>
        {lead && lead.stage !== 'proposal' && lead.stage !== 'won' && <button className="btn" onClick={markSent} disabled={!doc}>Mark proposal sent</button>}
      </div>
      {error && <div className="error no-print">{error}</div>}
      {!doc ? <p className="muted">{busy ? 'Writing the proposal…' : 'Loading…'}</p> : (
        <article className="proposal">
          <header className="p-head">
            <img src={LOGO_SRC} alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
            <div>
              <h1>Proposal</h1>
              <div className="muted">{doc.number} · {today}</div>
            </div>
          </header>
          <section className="p-parties">
            <div>
              <div className="p-label">Prepared for</div>
              <b>{lead?.name || '—'}</b>
              <div>{lead?.organization}</div>
              <div>{[lead?.city, lead?.email, lead?.phone].filter(Boolean).join(' · ')}</div>
            </div>
            <div>
              <div className="p-label">Prepared by</div>
              <b>{company}</b>
              <div>{[data?.settings?.website, data?.settings?.contact_email, data?.settings?.contact_phone].filter(Boolean).join(' · ')}</div>
            </div>
          </section>

          <h2>{data?.offering?.name || 'Our proposal'}</h2>
          <p contentEditable suppressContentEditableWarning onBlur={(e) => set('intro', e.currentTarget.innerText)}>{doc.intro}</p>

          <h3>Scope of work</h3>
          <ul>
            {doc.scope.map((x, i) => (
              <li key={i}>
                <span contentEditable suppressContentEditableWarning onBlur={(e) => setItem('scope', i, e.currentTarget.innerText)}>{x}</span>
                <button className="icon-btn no-print" onClick={() => delItem('scope', i)} title="Remove"><X size={12} /></button>
              </li>
            ))}
          </ul>
          <button className="link-btn no-print" onClick={() => addItem('scope')}><Plus size={13} className="inline-icon" /> Add a line</button>

          <h3>Timeline</h3>
          <p contentEditable suppressContentEditableWarning onBlur={(e) => set('timeline', e.currentTarget.innerText)}>{doc.timeline}</p>

          <h3>Investment</h3>
          <p contentEditable suppressContentEditableWarning onBlur={(e) => set('price', e.currentTarget.innerText)}>
            {doc.price || (Number(lead?.deal_value) ? `${inr(lead.deal_value)} (plus applicable GST)` : 'To be confirmed after the requirement discussion.')}
          </p>
          <p className="small muted">This proposal is valid for <span contentEditable suppressContentEditableWarning onBlur={(e) => set('validity', e.currentTarget.innerText)}>{doc.validity}</span>.</p>

          <h3>Why {company}</h3>
          <ul>
            {doc.why_us.map((x, i) => (
              <li key={i}>
                <span contentEditable suppressContentEditableWarning onBlur={(e) => setItem('why_us', i, e.currentTarget.innerText)}>{x}</span>
                <button className="icon-btn no-print" onClick={() => delItem('why_us', i)} title="Remove"><X size={12} /></button>
              </li>
            ))}
          </ul>
          <button className="link-btn no-print" onClick={() => addItem('why_us')}><Plus size={13} className="inline-icon" /> Add a line</button>

          <h3>Next steps</h3>
          <p contentEditable suppressContentEditableWarning>Reply to this proposal or call us to confirm. We will share the detailed plan and start within one week of the order.</p>

          <footer className="p-foot">
            <div>For {company}</div>
            <div className="p-sign">Authorised signatory</div>
          </footer>
          {doc.by === 'template' && <p className="small muted no-print">Written from your Offerings (no AI model, or the AI draft wasn't safe to use). Edit freely.</p>}
        </article>
      )}
    </div>
  );
}
