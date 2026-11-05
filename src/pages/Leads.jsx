import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Download, Phone, Mail, Search, MessagesSquare, Flame, BrainCircuit, FileText, CalendarCheck, UserCheck } from 'lucide-react';
import { supabase, STAGES, inr, timeAgo } from '../lib/supabase';
import Modal from '../components/Modal';
import { Field } from '../components/CrudPage';
import { csvDate, datedFilename, downloadCsv } from '../lib/csv';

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
  { key: 'source', label: 'Source', type: 'select', options: ['website', 'facebook', 'instagram', 'whatsapp', 'landing', 'outreach', 'finder', 'event', 'referral', 'call', 'other'].map((v) => ({ value: v, label: v })) },
  { key: 'assigned_to', label: 'Assigned to (team member email)' },
  { key: 'next_step', label: 'Next step', placeholder: 'e.g. Send proposal, call back after demo' },
  { key: 'next_step_at', label: 'Next step on', type: 'datetime', help: 'You get a reminder that morning.' },
  { key: 'interest', label: 'Interest', type: 'textarea', rows: 2 },
  { key: 'requirement', label: 'Requirement', type: 'textarea', rows: 3 },
  { key: 'notes', label: 'Notes', type: 'textarea', rows: 3 },
  { key: 'close_reason', label: 'Why won / why lost', type: 'textarea', rows: 2, help: 'Filled when a deal closes. Shown in Insights so you learn what works.' },
];

const TEMP = { hot: { label: 'Hot', cls: 'hot' }, warm: { label: 'Warm', cls: 'warm' }, cold: { label: 'Cold', cls: 'cold' } };
const dueText = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const days = Math.floor((new Date(d.toDateString()) - new Date(new Date().toDateString())) / 86400000);
  return days < 0 ? `overdue ${-days}d` : days === 0 ? 'today' : days === 1 ? 'tomorrow' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};

// columns of Leads → Export CSV
const LEAD_CSV_COLUMNS = [
  { header: 'Name', value: (l) => l.name },
  { header: 'Phone', value: (l) => l.phone },
  { header: 'Email', value: (l) => l.email },
  { header: 'Organisation', value: (l) => l.organization },
  { header: 'City', value: (l) => l.city },
  { header: 'Offering', value: (l) => l.offerings?.name },
  { header: 'Interest', value: (l) => l.interest },
  { header: 'Stage', value: (l) => STAGES.find((s) => s.key === l.stage)?.label ?? l.stage },
  { header: 'Deal value (INR)', value: (l) => l.deal_value },
  { header: 'Score', value: (l) => l.score },
  { header: 'Temperature', value: (l) => l.temperature },
  { header: 'Source', value: (l) => l.source },
  { header: 'Assigned to', value: (l) => l.assigned_to },
  { header: 'Next step', value: (l) => l.next_step },
  { header: 'Next step on', value: (l) => csvDate(l.next_step_at) },
  { header: 'Requirement', value: (l) => l.requirement },
  { header: 'Notes', value: (l) => l.notes },
  { header: 'Created', value: (l) => csvDate(l.created_at) },
];

export default function Leads() {
  const [leads, setLeads] = useState([]);
  const [convByLead, setConvByLead] = useState({});
  const [opts, setOpts] = useState({ offering_id: [], event_id: [] });
  const [editing, setEditing] = useState(null);
  const [q, setQ] = useState('');
  const [offering, setOffering] = useState('');
  const [error, setError] = useState('');
  const [me, setMe] = useState('');
  const [mine, setMine] = useState(false);
  const [temp, setTemp] = useState('');
  const [scoring, setScoring] = useState('');

  const load = async () => {
    const { data } = await supabase.from('leads').select('*, offerings(name)').order('updated_at', { ascending: false });
    setLeads(data ?? []);
    const { data: convs } = await supabase.from('conversations').select('id, lead_id').not('lead_id', 'is', null);
    setConvByLead(Object.fromEntries((convs ?? []).map((c) => [c.lead_id, c.id])));
  };

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setMe(data?.user?.email ?? ''));
    try { setMine(localStorage.getItem('pm_my_leads') === '1'); } catch { /* ignore */ }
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
      (!mine || (l.assigned_to ?? '').toLowerCase() === me.toLowerCase()) &&
      (!temp || l.temperature === temp) &&
      (!s || [l.name, l.phone, l.email, l.organization, l.city, l.interest].some((v) => v?.toLowerCase().includes(s))));
  }, [leads, q, offering, mine, me, temp]);

  const toggleMine = () => {
    setMine((v) => { try { localStorage.setItem('pm_my_leads', v ? '0' : '1'); } catch { /* ignore */ } return !v; });
  };

  // AI (or simple rules) labels every open lead hot / warm / cold and suggests a next step
  const scoreAll = async () => {
    setScoring('Scoring…');
    const { data, error: err } = await supabase.functions.invoke('autopilot', { body: { action: 'score_leads' } });
    setScoring(err ? 'Could not score — is the autopilot function deployed?' : `Scored ${data?.scored ?? 0} leads${data?.ai ? ' with AI' : ''}.`);
    setTimeout(() => setScoring(''), 5000);
    load();
  };

  const save = async (e) => {
    e.preventDefault();
    setError('');
    const { id, offerings, created_at, updated_at, ...payload } = editing;
    // a new date for the next step → remind again
    if (payload.next_step_at && new Date(payload.next_step_at) > new Date()) payload.next_step_alerted = false;
    const res = id ? await supabase.from('leads').update(payload).eq('id', id) : await supabase.from('leads').insert(payload);
    if (res.error) return setError(res.error.message);
    setEditing(null);
    load();
  };

  const moveStage = async (lead, stage) => {
    const patch = { stage };
    if (stage === 'won' || stage === 'lost') {
      const why = window.prompt(stage === 'won' ? 'Great! Why did we win this deal? (helps Insights)' : 'Why was this deal lost? (price, timing, competitor…)', lead.close_reason ?? '');
      if (why !== null && why.trim()) patch.close_reason = why.trim().slice(0, 500);
    }
    setLeads((ls) => ls.map((l) => (l.id === lead.id ? { ...l, ...patch } : l)));
    await supabase.from('leads').update(patch).eq('id', lead.id);
  };

  const exportCsv = () => downloadCsv(datedFilename('leads'), LEAD_CSV_COLUMNS, filtered);

  return (
    <div className="page wide">
      <div className="page-head">
        <div>
          <h1>Leads pipeline</h1>
          <p className="muted">Leads captured by the chatbot appear here automatically. Move them forward as deals progress.</p>
        </div>
        <div className="row">
          {scoring && <span className="small muted">{scoring}</span>}
          <button className="btn ghost" onClick={scoreAll} disabled={scoring === 'Scoring…'}><BrainCircuit size={16} /> Score leads</button>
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
        <select value={temp} onChange={(e) => setTemp(e.target.value)}>
          <option value="">Hot, warm & cold</option>
          <option value="hot">🔥 Hot only</option>
          <option value="warm">Warm only</option>
          <option value="cold">Cold only</option>
        </select>
        <button className={`btn ${mine ? 'primary' : 'ghost'}`} onClick={toggleMine} title={me}><UserCheck size={16} /> My leads</button>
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
                  {l.temperature && (
                    <div className={`temp ${TEMP[l.temperature]?.cls}`} title={l.ai_note || ''}>
                      {l.temperature === 'hot' && <Flame size={12} />} {TEMP[l.temperature]?.label}{l.ai_note ? ` · ${l.ai_note}` : ''}
                    </div>
                  )}
                  {l.next_step && (
                    <div className={`next-step ${l.next_step_at && new Date(l.next_step_at) < new Date() ? 'late' : ''}`}>
                      <CalendarCheck size={12} /> {l.next_step}{l.next_step_at ? ` · ${dueText(l.next_step_at)}` : ''}
                    </div>
                  )}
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
            {editing.id && <Link className="btn ghost" to={`/proposal/${editing.id}`}><FileText size={15} /> Proposal</Link>}
            {editing.id && me && editing.assigned_to !== me && (
              <button className="btn ghost" type="button" onClick={() => setEditing((p) => ({ ...p, assigned_to: me }))}><UserCheck size={15} /> Assign to me</button>
            )}
            <button className="btn ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn primary" form="lead-form">Save</button>
          </>}>
          {editing.temperature && (
            <div className={`temp ${TEMP[editing.temperature]?.cls}`} style={{ marginBottom: 12 }}>
              <BrainCircuit size={13} /> {TEMP[editing.temperature]?.label} lead{editing.ai_note ? ` — ${editing.ai_note}` : ''}
            </div>
          )}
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
