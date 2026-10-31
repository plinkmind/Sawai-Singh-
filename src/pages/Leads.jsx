import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Download, Phone, Mail, Search, MessagesSquare } from 'lucide-react';
import { supabase, STAGES, inr, timeAgo } from '../lib/supabase';
import Modal from '../components/Modal';
import { Field } from '../components/CrudPage';

const leadFields = [
  { key: 'name', label: 'Name' },
  { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email', type: 'email' },
  { key: 'organization', label: 'Organisation' },
  { key: 'city', label: 'City' },
  { key: 'offering_id', label: 'Offering', type: 'select' },
  { key: 'event_id', label: 'Event', type: 'select' },
  { key: 'stage', label: 'Stage', type: 'select', options: STAGES.map((s) => ({ value: s.key, label: s.label })) },
  { key: 'deal_value', label: 'Deal value (₹)', type: 'number' },
  { key: 'score', label: 'Lead score (0–100)', type: 'number' },
  { key: 'source', label: 'Source', type: 'select', options: ['website', 'landing', 'outreach', 'finder', 'event', 'referral', 'call', 'other'].map((v) => ({ value: v, label: v })) },
  { key: 'assigned_to', label: 'Assigned to' },
  { key: 'interest', label: 'Interest', type: 'textarea', rows: 2 },
  { key: 'requirement', label: 'Requirement', type: 'textarea', rows: 3 },
  { key: 'notes', label: 'Notes', type: 'textarea', rows: 3 },
];

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export default function Leads() {
  const [leads, setLeads] = useState([]);
  const [convByLead, setConvByLead] = useState({});
  const [opts, setOpts] = useState({ offering_id: [], event_id: [] });
  const [editing, setEditing] = useState(null);
  const [q, setQ] = useState('');
  const [offering, setOffering] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    const { data } = await supabase.from('leads').select('*, offerings(name)').order('updated_at', { ascending: false });
    setLeads(data ?? []);
    const { data: convs } = await supabase.from('conversations').select('id, lead_id').not('lead_id', 'is', null);
    setConvByLead(Object.fromEntries((convs ?? []).map((c) => [c.lead_id, c.id])));
  };

  useEffect(() => {
    load();
    Promise.all([
      supabase.from('offerings').select('id, name').order('name'),
      supabase.from('events').select('id, title').order('start_at', { ascending: false }),
    ]).then(([o, e]) => setOpts({
      offering_id: (o.data ?? []).map((r) => ({ value: r.id, label: r.name })),
      event_id: (e.data ?? []).map((r) => ({ value: r.id, label: r.title })),
    }));
  }, []);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return leads.filter((l) =>
      (!offering || l.offering_id === offering) &&
      (!s || [l.name, l.phone, l.email, l.organization, l.city, l.interest].some((v) => v?.toLowerCase().includes(s))));
  }, [leads, q, offering]);

  const save = async (e) => {
    e.preventDefault();
    setError('');
    const { id, offerings, created_at, updated_at, ...payload } = editing;
    const res = id ? await supabase.from('leads').update(payload).eq('id', id) : await supabase.from('leads').insert(payload);
    if (res.error) return setError(res.error.message);
    setEditing(null);
    load();
  };

  const moveStage = async (lead, stage) => {
    setLeads((ls) => ls.map((l) => (l.id === lead.id ? { ...l, stage } : l)));
    await supabase.from('leads').update({ stage }).eq('id', lead.id);
  };

  const exportCsv = () => {
    const cols = ['name', 'phone', 'email', 'organization', 'city', 'interest', 'stage', 'deal_value', 'score', 'source', 'requirement', 'notes', 'created_at'];
    const rows = filtered.map((l) => [...cols.map((c) => csvCell(l[c])), csvCell(l.offerings?.name)].join(','));
    const blob = new Blob([[...cols, 'offering'].join(',') + '\n' + rows.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `plinkmind-leads-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };

  return (
    <div className="page wide">
      <div className="page-head">
        <div>
          <h1>Leads pipeline</h1>
          <p className="muted">Leads captured by the chatbot appear here automatically. Move them forward as deals progress.</p>
        </div>
        <div className="row">
          <button className="btn ghost" onClick={exportCsv}><Download size={16} /> Export CSV</button>
          <button className="btn primary" onClick={() => setEditing({ stage: 'new', source: 'call', score: 50, deal_value: 0 })}><Plus size={16} /> Add lead</button>
        </div>
      </div>

      <div className="toolbar">
        <div className="search"><Search size={16} /><input placeholder="Search name, phone, company…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select value={offering} onChange={(e) => setOffering(e.target.value)}>
          <option value="">All offerings</option>
          {opts.offering_id.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </div>

      <div className="kanban">
        {STAGES.map((st) => {
          const col = filtered.filter((l) => l.stage === st.key);
          const total = col.reduce((s, l) => s + Number(l.deal_value || 0), 0);
          return (
            <div key={st.key} className="kcol"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { const id = e.dataTransfer.getData('id'); const l = leads.find((x) => x.id === id); if (l && l.stage !== st.key) moveStage(l, st.key); }}>
              <div className="kcol-head">
                <span className="dot" style={{ background: st.color }} />
                <b>{st.label}</b>
                <span className="muted small">{col.length}</span>
                {total > 0 && <span className="muted small kcol-total">{inr(total)}</span>}
              </div>
              {col.map((l) => (
                <div key={l.id} className="kcard" draggable
                  onDragStart={(e) => e.dataTransfer.setData('id', l.id)}
                  onClick={() => setEditing({ ...l })}>
                  <div className="kcard-top">
                    <b>{l.name || 'Unnamed visitor'}</b>
                    <span className={`score ${l.score >= 70 ? 'hot' : l.score >= 40 ? 'warm' : ''}`}>{l.score}</span>
                  </div>
                  {l.organization && <div className="small muted">{l.organization}{l.city ? ` · ${l.city}` : ''}</div>}
                  {l.offerings?.name && <span className="tag">{l.offerings.name}</span>}
                  {l.interest && <div className="small clamp2">{l.interest}</div>}
                  <div className="kcard-foot">
                    {l.phone && <a href={`tel:${l.phone}`} onClick={(e) => e.stopPropagation()} title={l.phone}><Phone size={14} /></a>}
                    {l.email && <a href={`mailto:${l.email}`} onClick={(e) => e.stopPropagation()} title={l.email}><Mail size={14} /></a>}
                    {convByLead[l.id] && <Link to={`/inbox?c=${convByLead[l.id]}`} onClick={(e) => e.stopPropagation()} title="Open chat"><MessagesSquare size={14} /></Link>}
                    <span className="muted small" style={{ marginLeft: 'auto' }}>{timeAgo(l.updated_at)}</span>
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>

      {editing && (
        <Modal wide title={editing.id ? editing.name || 'Lead' : 'New lead'} onClose={() => setEditing(null)}
          footer={<>
            {editing.id && <button className="btn ghost danger" type="button" style={{ marginRight: 'auto' }}
              onClick={async () => { if (confirm('Delete this lead?')) { await supabase.from('leads').delete().eq('id', editing.id); setEditing(null); load(); } }}>Delete</button>}
            <button className="btn ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn primary" form="lead-form">Save</button>
          </>}>
          <form id="lead-form" className="form-grid" onSubmit={save}>
            {leadFields.map((f) => (
              <Field key={f.key} field={f} value={editing[f.key]} options={opts[f.key]}
                onChange={(k, v) => setEditing((p) => ({ ...p, [k]: v }))} />
            ))}
            {error && <div className="error">{error}</div>}
          </form>
        </Modal>
      )}
    </div>
  );
}
