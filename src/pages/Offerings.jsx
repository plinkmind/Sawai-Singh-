import { useEffect, useState } from 'react';
import { Globe, Sparkles, Check } from 'lucide-react';
import CrudPage from '../components/CrudPage';
import Modal from '../components/Modal';
import { supabase } from '../lib/supabase';

const CATEGORIES = ['Education', 'Healthcare', 'Real Estate', 'Construction', 'Manufacturing', 'Software & IT', 'Professional services', 'Marketing & events', 'Hospitality', 'Retail', 'Drone', 'Defence', 'VR/XR', 'Other'];

const fields = [
  { key: 'name', label: 'Name', required: true, placeholder: 'e.g. Solar rooftop installation' },
  { key: 'category', label: 'Category', type: 'select', options: CATEGORIES.map((v) => ({ value: v, label: v })), help: 'The category decides which searches the Opportunity Finder runs for this offering.' },
  { key: 'description', label: 'Description', type: 'textarea', help: 'What it is, in plain words. The chatbot uses this to explain the offering.' },
  { key: 'use_cases', label: 'Use cases', type: 'textarea' },
  { key: 'target_customers', label: 'Best for (target customers)', placeholder: 'Schools, hospitals, builders…' },
  { key: 'price_range', label: 'Price range', placeholder: 'Leave empty if the bot should not quote prices' },
  { key: 'link', label: 'Link (brochure / page)', type: 'url' },
  { key: 'keywords', label: 'Finder keywords (comma separated)', placeholder: 'e.g. rooftop solar, solar EPC, net metering', help: 'Optional. Extra words to search for. Left empty, the finder picks them from the description.' },
  { key: 'active', label: 'Active — the chatbot can recommend it and the finder searches for it', type: 'checkbox' },
];

async function invoke(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch { /* keep */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

// Connect your website → the app reads it and suggests offerings with search keywords
function ImportWebsite({ onAdded }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [picked, setPicked] = useState({});
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    supabase.from('bot_settings').select('website_url').eq('id', 1).maybeSingle()
      .then(({ data }) => setUrl(data?.website_url || ''));
  }, []);

  const read = async (e) => {
    e?.preventDefault();
    setBusy(true); setError(''); setResult(null);
    try {
      const r = await invoke('finder', { action: 'import_site', url });
      setResult(r);
      setPicked(Object.fromEntries(r.drafts.map((_, i) => [i, true])));
      await supabase.from('bot_settings').update({ website_url: url }).eq('id', 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const edit = (i, k, v) => setResult((r) => ({ ...r, drafts: r.drafts.map((d, j) => (j === i ? { ...d, [k]: v } : d)) }));

  const add = async () => {
    setAdding(true); setError('');
    const rows = result.drafts.filter((_, i) => picked[i]).map((d) => ({
      name: d.name, category: d.category, description: d.description, keywords: d.keywords, link: d.link, active: true,
    }));
    const { error } = await supabase.from('offerings').insert(rows);
    if (error) { setAdding(false); return setError(error.message); }
    try { await invoke('finder', { action: 'sync' }); } catch { /* sources also update on the next run */ }
    setAdding(false); setOpen(false); setResult(null);
    onAdded(rows.length);
  };

  return (
    <>
      <div className="card connect-site">
        <div>
          <h2 className="card-title" style={{ margin: 0 }}><Globe size={16} className="inline-icon" /> Connect your website</h2>
          <p className="small muted" style={{ margin: '4px 0 0' }}>
            The app reads your website, suggests offerings with search keywords, and the Opportunity Finder starts looking for buyers for each one.
          </p>
        </div>
        <button className="btn primary" onClick={() => setOpen(true)}><Sparkles size={16} /> Read my website</button>
      </div>

      {open && (
        <Modal wide title="Connect your website" onClose={() => setOpen(false)}
          footer={result?.drafts?.length ? <>
            <button className="btn ghost" type="button" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn primary" disabled={adding || !Object.values(picked).some(Boolean)} onClick={add}>
              <Check size={16} /> {adding ? 'Adding…' : `Add ${Object.values(picked).filter(Boolean).length} offering(s)`}
            </button>
          </> : null}>
          <form className="row" onSubmit={read} style={{ marginBottom: 12 }}>
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://yourcompany.com" style={{ flex: 1, minWidth: 220 }} />
            <button className="btn primary" disabled={busy}>{busy ? 'Reading…' : 'Read website'}</button>
          </form>
          {busy && <p className="muted small">Reading your home page and up to 8 linked pages… this takes about 20 seconds.</p>}
          {error && <div className="error">{error}</div>}
          {result && (
            <>
              <p className="small muted">Read {result.pages.length} page(s). {result.drafts.length ? 'Check the suggestions, edit anything, and add the ones you want.' : 'No clear offerings found — add them by hand with "Add", or try a services page address.'}</p>
              {result.drafts.map((d, i) => (
                <div key={i} className={`draft ${picked[i] ? 'on' : ''}`}>
                  <label className="check" style={{ marginBottom: 6 }}>
                    <input type="checkbox" checked={!!picked[i]} onChange={() => setPicked((p) => ({ ...p, [i]: !p[i] }))} />
                    <span className="tag">{d.category}</span>
                  </label>
                  <div className="form-grid">
                    <label className="field"><span>Name</span><input value={d.name} onChange={(e) => edit(i, 'name', e.target.value)} /></label>
                    <label className="field"><span>Category</span>
                      <select value={d.category} onChange={(e) => edit(i, 'category', e.target.value)}>
                        {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                      </select>
                    </label>
                    <label className="field"><span>Description</span><textarea rows={2} value={d.description} onChange={(e) => edit(i, 'description', e.target.value)} /></label>
                    <label className="field"><span>Finder keywords</span><textarea rows={2} value={d.keywords} onChange={(e) => edit(i, 'keywords', e.target.value)} /></label>
                  </div>
                </div>
              ))}
              {result.errors?.length > 0 && <p className="small muted">Some pages could not be read: {result.errors.length}.</p>}
            </>
          )}
        </Modal>
      )}
    </>
  );
}

export default function Offerings() {
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState('');
  return (
    <>
      <div className="page" style={{ paddingBottom: 0 }}>
        <ImportWebsite onAdded={(n) => {
          setVersion((v) => v + 1);
          setNotice(`${n} offering(s) added. The Opportunity Finder will search for buyers for them on its next run (or click Find now in Opportunities).`);
        }} />
        {notice && <div className="onotice">{notice}</div>}
      </div>
      <CrudPage
        key={version}
        table="offerings"
        title="Offerings"
        subtitle="Everything you sell. The chatbot answers from here, and the Opportunity Finder searches for buyers for every active offering."
        fields={fields}
        defaults={{ active: true }}
        orderBy="created_at"
        ascending
        renderCard={(o) => (
          <>
            <div className="item-top">
              <span className="tag">{o.category || 'Uncategorised'}</span>
              {!o.active && <span className="tag muted-tag">Hidden</span>}
            </div>
            <h3>{o.name}</h3>
            <p className="clamp">{o.description}</p>
            {o.target_customers && <p className="small muted"><b>Best for:</b> {o.target_customers}</p>}
            {o.keywords && <p className="small muted"><b>Finder keywords:</b> {o.keywords}</p>}
            {o.price_range && <p className="small muted"><b>Price:</b> {o.price_range}</p>}
          </>
        )}
      />
    </>
  );
}
