import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, Download, Phone, Mail, Search, MessagesSquare, Flame, BrainCircuit, FileText, CalendarCheck, UserCheck, Trash2, X, HelpCircle } from 'lucide-react';
import { supabase, STAGES, inr, timeAgo } from '../lib/supabase';
import Modal from '../components/Modal';
import LeadDetail from '../components/LeadDetail';
import { Field } from '../components/CrudPage';
import { csvDate, datedFilename, downloadCsv } from '../lib/csv';
import { useTeam, initials, avatarColor } from '../lib/team';
import { filterLeads, stagePatch } from '../lib/leadFilters';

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
  { key: 'assigned_to', label: 'Assigned to', type: 'select' },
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
  { header: 'Assigned on', value: (l) => csvDate(l.assigned_at) },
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
  const [viewing, setViewing] = useState(null); // lead detail: conversation + timeline
  const [asks, setAsks] = useState(() => new Set()); // leads where the bot waits for the team's answer
  const [q, setQ] = useState(() => new URLSearchParams(window.location.search).get('q') ?? ''); // from the search box in the top bar
  const [offering, setOffering] = useState('');
  const [error, setError] = useState('');
  const [me, setMe] = useState('');
  const [owner, setOwner] = useState('');
  const [temp, setTemp] = useState('');
  const [scoring, setScoring] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [bulkMsg, setBulkMsg] = useState('');
  const { activeMembers, members, isAdmin, memberName } = useTeam();
  const [params] = useSearchParams();

  // "Assigned to" choices: active members, plus whoever a lead is assigned to now
  const assigneeOptions = useMemo(() => {
    const list = activeMembers.map((m) => ({ value: m.email, label: m.name ? `${m.name} (${m.email})` : m.email }));
    const extra = editing?.assigned_to && !list.some((o) => o.value.toLowerCase() === editing.assigned_to.toLowerCase())
      ? [{ value: editing.assigned_to, label: `${editing.assigned_to} (not on the team)` }] : [];
    if (!list.length && me) list.push({ value: me, label: me });
    return [...list, ...extra];
  }, [activeMembers, editing?.assigned_to, me]);

  const load = async () => {
    const { data } = await supabase.from('leads').select('*, offerings(name)').order('updated_at', { ascending: false });
    setLeads(data ?? []);
    const { data: convs } = await supabase.from('conversations').select('id, lead_id').not('lead_id', 'is', null);
    setConvByLead(Object.fromEntries((convs ?? []).map((c) => [c.lead_id, c.id])));
    const { data: qs } = await supabase.from('owner_questions').select('lead_id').eq('status', 'open');
    setAsks(new Set((qs ?? []).map((x) => x.lead_id).filter(Boolean)));
    // /leads?lead=<id> (from Conversations or an alert) opens that lead
    const want = new URLSearchParams(window.location.search).get('lead');
    if (want) {
      const l = (data ?? []).find((x) => x.id === want);
      if (l) setViewing(l);
    }
  };

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setMe(data?.user?.email ?? ''));
    // a link like /leads?owner=me&temp=hot (from the Dashboard) wins over the remembered filter
    if (params.has('owner') || params.has('temp')) {
      setOwner(params.get('owner') ?? '');
      setTemp(params.get('temp') ?? '');
    } else {
      try { setOwner(localStorage.getItem('pm_lead_owner') ?? (localStorage.getItem('pm_my_leads') === '1' ? 'me' : '')); } catch { /* ignore */ }
    }
    load();
    Promise.all([
      supabase.from('offerings').select('id, name').order('name'),
      supabase.from('events').select('id, title').order('start_at', { ascending: false }),
    ]).then(([o, e]) => setOpts({
      offering_id: (o.data ?? []).map((r) => ({ value: r.id, label: r.name })),
      event_id: (e.data ?? []).map((r) => ({ value: r.id, label: r.title })),
    }));
  }, []);

  const filtered = useMemo(() => filterLeads(leads, { q, offering, owner, me, temp }), [leads, q, offering, owner, me, temp]);

  const changeOwner = (v) => {
    setOwner(v);
    try { localStorage.setItem('pm_lead_owner', v); } catch { /* ignore */ }
  };

  // ───── bulk actions ─────
  const selectedLeads = filtered.filter((l) => selected.has(l.id));
  const toggleSelect = (id) => setSelected((prev) => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });
  const selectColumn = (ids, on) => setSelected((prev) => {
    const next = new Set(prev);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    return next;
  });
  const clearSelection = () => setSelected(new Set());
  const flashBulk = (t) => { setBulkMsg(t); setTimeout(() => setBulkMsg(''), 4000); };

  const bulkUpdate = async (patch, label) => {
    const ids = selectedLeads.map((l) => l.id);
    if (!ids.length) return;
    setLeads((ls) => ls.map((l) => (selected.has(l.id) ? { ...l, ...patch } : l)));
    const { error: err } = await supabase.from('leads').update(patch).in('id', ids);
    if (err) { flashBulk(err.message); load(); return; }
    flashBulk(`${label} — ${ids.length} lead${ids.length > 1 ? 's' : ''}`);
    clearSelection();
  };

  const bulkStage = (stage) => {
    if (!stage) return;
    let reason = '';
    if (stage === 'won' || stage === 'lost') {
      reason = window.prompt(stage === 'won' ? 'Why did we win these deals? (optional, helps Insights)' : 'Why were these deals lost? (optional)') ?? '';
    }
    bulkUpdate(stagePatch(stage, reason), `Moved to ${STAGES.find((x) => x.key === stage)?.label}`);
  };

  const bulkDelete = async () => {
    const ids = selectedLeads.map((l) => l.id);
    if (!ids.length || !confirm(`Delete ${ids.length} lead${ids.length > 1 ? 's' : ''}? This can't be undone.`)) return;
    const { error: err } = await supabase.from('leads').delete().in('id', ids);
    if (err) return flashBulk(err.message);
    setLeads((ls) => ls.filter((l) => !selected.has(l.id)));
    flashBulk(`Deleted ${ids.length}`);
    clearSelection();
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
    let why = '';
    if (stage === 'won' || stage === 'lost') {
      why = window.prompt(stage === 'won' ? 'Great! Why did we win this deal? (helps Insights)' : 'Why was this deal lost? (price, timing, competitor…)', lead.close_reason ?? '') ?? '';
    }
    const patch = stagePatch(stage, why);
    setLeads((ls) => ls.map((l) => (l.id === lead.id ? { ...l, ...patch } : l)));
    await supabase.from('leads').update(patch).eq('id', lead.id);
  };

  const exportCsv = () => downloadCsv(datedFilename('leads'), LEAD_CSV_COLUMNS, filtered);

  return (
    <div className="page wide">
      <div className="page-head">
        <div>
          <h1>Leads</h1>
          <p className="muted">Every client who replies to the bot becomes a lead here. Click a lead to read the whole conversation and what the bot did.</p>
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
        <select value={owner} onChange={(e) => changeOwner(e.target.value)} title="Whose leads">
          <option value="">Everyone's leads</option>
          <option value="me">My leads</option>
          <option value="none">Unassigned</option>
          {members.filter((m) => m.email !== me).map((m) => <option key={m.user_id} value={m.email}>{m.name || m.email}</option>)}
        </select>
      </div>

      {selectedLeads.length > 0 && (
        <div className="bulk-bar">
          <b>{selectedLeads.length} selected</b>
          {bulkMsg && <span className="small">{bulkMsg}</span>}
          <select value="" onChange={(e) => bulkStage(e.target.value)} className="bulk-select">
            <option value="">Move to…</option>
            {STAGES.map((st) => <option key={st.key} value={st.key}>{st.label}</option>)}
          </select>
          <select value="" onChange={(e) => e.target.value && bulkUpdate({ assigned_to: e.target.value === '__none' ? null : e.target.value }, e.target.value === '__none' ? 'Unassigned' : `Assigned to ${memberName(e.target.value)}`)} className="bulk-select">
            <option value="">Assign to…</option>
            {assigneeOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            <option value="__none">Nobody</option>
          </select>
          <select value="" onChange={(e) => e.target.value && bulkUpdate({ temperature: e.target.value === '__none' ? null : e.target.value }, 'Temperature set')} className="bulk-select">
            <option value="">Hot / warm / cold…</option>
            <option value="hot">Hot</option>
            <option value="warm">Warm</option>
            <option value="cold">Cold</option>
            <option value="__none">Clear</option>
          </select>
          <button className="btn ghost sm" onClick={() => downloadCsv(datedFilename('leads-selected'), LEAD_CSV_COLUMNS, selectedLeads)}><Download size={14} /> CSV</button>
          {isAdmin && <button className="btn ghost sm" onClick={bulkDelete}><Trash2 size={14} /> Delete</button>}
          <button className="btn ghost sm" onClick={clearSelection} title="Clear selection"><X size={14} /></button>
        </div>
      )}
      {!selectedLeads.length && bulkMsg && <p className="small muted">{bulkMsg}</p>}

      <div className="kanban">
        {STAGES.map((st) => {
          const col = filtered.filter((l) => l.stage === st.key);
          const total = col.reduce((s, l) => s + Number(l.deal_value || 0), 0);
          return (
            <div key={st.key} className="kcol"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { const id = e.dataTransfer.getData('id'); const l = leads.find((x) => x.id === id); if (l && l.stage !== st.key) moveStage(l, st.key); }}>
              <div className="kcol-head">
                {col.length > 0 && (
                  <input type="checkbox" className="opp-check" title="Select this column"
                    checked={col.every((l) => selected.has(l.id))}
                    onChange={(e) => selectColumn(col.map((l) => l.id), e.target.checked)} />
                )}
                <span className="dot" style={{ background: st.color }} />
                <b>{st.label}</b>
                <span className="muted small">{col.length}</span>
                {total > 0 && <span className="muted small kcol-total">{inr(total)}</span>}
              </div>
              {col.map((l) => (
                <div key={l.id} className={`kcard ${selected.has(l.id) ? 'selected' : ''}`} draggable
                  onDragStart={(e) => e.dataTransfer.setData('id', l.id)}
                  onClick={() => setViewing(l)}>
                  <div className="kcard-top">
                    <input type="checkbox" className="opp-check" checked={selected.has(l.id)}
                      onClick={(e) => e.stopPropagation()} onChange={() => toggleSelect(l.id)} aria-label="Select lead" />
                    <b className="kcard-name">{l.name || 'Unnamed visitor'}</b>
                    <span className={`score ${l.score >= 70 ? 'hot' : l.score >= 40 ? 'warm' : ''}`}>{l.score}</span>
                  </div>
                  {l.organization && <div className="small muted">{l.organization}{l.city ? ` · ${l.city}` : ''}</div>}
                  {l.offerings?.name && <span className="tag">{l.offerings.name}</span>}
                  {asks.has(l.id) && <div className="tag hot-tag" style={{ marginTop: 4 }}><HelpCircle size={11} className="inline-icon" /> Bot asks you</div>}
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
                    {convByLead[l.id] && <Link to={`/conversations?c=${convByLead[l.id]}`} onClick={(e) => e.stopPropagation()} title="Open chat"><MessagesSquare size={14} /></Link>}
                    <span className="muted small" style={{ marginLeft: 'auto' }}>{timeAgo(l.updated_at)}</span>
                    {l.assigned_to
                      ? <span className="avatar sm" style={{ background: avatarColor(l.assigned_to.toLowerCase()) }} title={`Assigned to ${memberName(l.assigned_to)}`}>{initials(memberName(l.assigned_to))}</span>
                      : <span className="avatar sm unassigned" title="Nobody assigned">?</span>}
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>

      {viewing && !editing && (
        <LeadDetail lead={viewing} onClose={() => setViewing(null)} onEdit={() => { setEditing({ ...viewing }); setViewing(null); }} />
      )}

      {editing && (
        <Modal wide title={editing.id ? editing.name || 'Lead' : 'New lead'} onClose={() => setEditing(null)}
          footer={<>
            {editing.id && isAdmin && <button className="btn ghost danger" type="button" style={{ marginRight: 'auto' }}
              onClick={async () => { if (confirm('Delete this lead?')) { await supabase.from('leads').delete().eq('id', editing.id); setEditing(null); load(); } }}>Delete</button>}
            {editing.id && <Link className="btn ghost" to={`/proposal/${editing.id}`}><FileText size={15} /> Proposal</Link>}
            {editing.id && me && (editing.assigned_to ?? '').toLowerCase() !== me.toLowerCase() && (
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
              <Field key={f.key} field={f} value={editing[f.key]} options={f.key === 'assigned_to' ? assigneeOptions : opts[f.key]}
                onChange={(k, v) => setEditing((p) => ({ ...p, [k]: v }))} />
            ))}
            {error && <div className="error">{error}</div>}
          </form>
        </Modal>
      )}
    </div>
  );
}
