import { useEffect, useMemo, useState } from 'react';
import {
  Plus, Copy, Check, Mail, UserPlus, MessageCircle, Send, Reply, PauseCircle, Ban, Pencil, Trash2,
  AlertTriangle, CalendarClock, Users, Inbox as InboxIcon, ShieldCheck,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import Modal from '../components/Modal';
import { Field } from '../components/CrudPage';
import {
  SEQUENCES, ROLES, LIBRARY, LABELS, CHANNEL_LABEL, DAILY_EMAIL_LIMIT,
  defaultSequenceFor, buildMessage, fillLinks, ymd, addDaysYmd,
} from '../outreach/sequences';

const STATUS = {
  active: { label: 'Active', cls: 'bot' },
  replied: { label: 'Replied', cls: 'replied' },
  finished: { label: 'Finished', cls: 'closed' },
  stopped: { label: 'Stopped', cls: 'closed' },
  opted_out: { label: 'Opted out', cls: 'optout' },
};

const fmtDay = (s) => (s ? new Date(`${s}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');

function readName() {
  try { return localStorage.getItem('pm_outreach_name') ?? ''; } catch { return ''; }
}
function saveName(v) {
  try { localStorage.setItem('pm_outreach_name', v); } catch { /* ignore */ }
}

function CopyBtn({ text, label = 'Copy', primary }) {
  const [ok, setOk] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setOk(true);
      setTimeout(() => setOk(false), 1500);
    } catch { /* clipboard blocked */ }
  };
  return (
    <button type="button" className={`btn sm ${primary ? 'primary' : ''}`} onClick={copy}>
      {ok ? <Check size={14} /> : <Copy size={14} />} {ok ? 'Copied' : label}
    </button>
  );
}

const waNumber = (phone) => {
  const d = (phone ?? '').replace(/\D/g, '');
  return d.length === 10 ? `91${d}` : d;
};

// ───────────── One task: the next message for one prospect ─────────────
function TaskCard({ p, yourName, today, onSent, onReplied, onStop, onOptOut, onEdit }) {
  const seq = SEQUENCES[p.sequence];
  const step = seq?.steps[p.current_step];
  if (!step) return null;
  const msg = buildMessage(p, step, yourName);
  const overdue = p.next_due < today;
  const tooLong = step.channel === 'linkedin_connect' && msg.body.length > 300;
  const blocked = msg.missing.length > 0 || tooLong;
  const mailto = p.email
    ? `mailto:${encodeURIComponent(p.email)}?subject=${encodeURIComponent(msg.subject)}&body=${encodeURIComponent(msg.body)}`
    : null;

  return (
    <div className="card otask">
      <div className="otask-head">
        <div>
          <b>{p.name}</b>
          <div className="small muted">{[p.role, p.organization, p.city].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="row">
          <span className="tag">{seq.short} · step {p.current_step + 1} of {seq.steps.length}</span>
          <span className="tag muted-tag">{CHANNEL_LABEL[step.channel]}</span>
          {overdue && <span className="tag warn-tag">Due {fmtDay(p.next_due)}</span>}
        </div>
      </div>

      {step.note && <p className="small muted onote">{step.note}</p>}
      {msg.subject && <div className="omsg-subject"><span className="muted">Subject:</span> {msg.subject}</div>}
      <pre className="omsg">{msg.body}</pre>
      {step.channel === 'linkedin_connect' && (
        <div className={`small ${tooLong ? 'danger-text' : 'muted'}`}>{msg.body.length} / 300 characters (LinkedIn's limit for connection notes)</div>
      )}

      {msg.missing.length > 0 && (
        <div className="owarn">
          <AlertTriangle size={14} />
          Fill in before sending: {msg.missing.map((k) => LABELS[k] ?? k).join(', ')}.
          {msg.missing.some((k) => k !== 'your_name') && <button className="link-btn" onClick={() => onEdit(p)}>Edit prospect</button>}
        </div>
      )}

      <div className="otask-actions">
        {msg.subject && <CopyBtn text={msg.subject} label="Copy subject" />}
        <CopyBtn text={msg.body} label="Copy message" />
        {step.channel === 'email' && mailto && !blocked && (
          <a className="btn sm" href={mailto}><Mail size={14} /> Open in email</a>
        )}
        {step.channel.startsWith('linkedin') && p.linkedin_url && (
          <a className="btn sm" href={p.linkedin_url} target="_blank" rel="noreferrer"><UserPlus size={14} /> Open LinkedIn</a>
        )}
        {p.whatsapp_ok && p.phone && !blocked && (
          <a className="btn sm" href={`https://wa.me/${waNumber(p.phone)}?text=${encodeURIComponent(msg.body)}`} target="_blank" rel="noreferrer">
            <MessageCircle size={14} /> WhatsApp
          </a>
        )}
        <span className="spacer" />
        <button className="btn sm primary" disabled={blocked} onClick={() => onSent(p)} title="Click after you have actually sent it">
          <Send size={14} /> Mark sent
        </button>
        <button className="btn sm" onClick={() => onReplied(p)}><Reply size={14} /> They replied</button>
        <button className="btn sm ghost" onClick={() => onStop(p)} title="Pause this sequence"><PauseCircle size={14} /> Stop</button>
        <button className="btn sm ghost danger" onClick={() => onOptOut(p)} title="They asked not to be contacted"><Ban size={14} /> Opted out</button>
      </div>
    </div>
  );
}

// ───────────── Page ─────────────
const prospectFields = [
  { key: 'name', label: 'Name', required: true, placeholder: 'e.g. Mrs. Anjali Mehta' },
  { key: 'role', label: 'Role', type: 'select', options: ROLES.map((r) => ({ value: r, label: r })) },
  { key: 'organization', label: 'School / group', placeholder: 'e.g. ABC Public School' },
  { key: 'city', label: 'City' },
  { key: 'email', label: 'Email', type: 'email' },
  { key: 'phone', label: 'Phone' },
  { key: 'linkedin_url', label: 'LinkedIn profile URL', type: 'url', placeholder: 'https://www.linkedin.com/in/…' },
  {
    key: 'sequence', label: 'Sequence', type: 'select',
    options: Object.entries(SEQUENCES).map(([k, s]) => ({ value: k, label: s.name })),
  },
  { key: 'next_due', label: 'Next message due', type: 'date' },
  { key: 'chapter', label: 'Chapter they care about', placeholder: 'e.g. cell structure (Class 8)' },
  {
    key: 'hook', label: 'Personal hook', type: 'textarea', rows: 2,
    help: 'One true sentence about them or their school, e.g. "Congratulations on your science exhibition last week." No hook = don\'t send yet.',
  },
  { key: 'whatsapp_ok', label: 'They shared their WhatsApp number or asked to be contacted there', type: 'checkbox' },
  { key: 'notes', label: 'Notes', type: 'textarea', rows: 2 },
];

export default function Outreach() {
  const [tab, setTab] = useState('today');
  const [prospects, setProspects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [sentToday, setSentToday] = useState({ total: 0, email: 0 });
  const [editing, setEditing] = useState(null);
  const [original, setOriginal] = useState(null);
  const [filter, setFilter] = useState('all');
  const [yourName, setYourName] = useState(readName);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const today = ymd(new Date());

  const load = async () => {
    const { data, error } = await supabase.from('prospects').select('*').order('next_due').order('created_at');
    if (error) setError(error.message.includes('prospects') ? 'Run supabase/migrations/003_outreach.sql in Supabase first.' : error.message);
    setProspects(data ?? []);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const { data: log } = await supabase.from('outreach_log').select('channel').gte('sent_at', start.toISOString());
    setSentToday({ total: log?.length ?? 0, email: (log ?? []).filter((l) => l.channel === 'email').length });
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const flash = (t) => { setNotice(t); setTimeout(() => setNotice(''), 3500); };

  const due = useMemo(() => prospects.filter((p) => p.status === 'active' && p.next_due <= today), [prospects, today]);
  const upcoming = useMemo(
    () => prospects.filter((p) => p.status === 'active' && p.next_due > today && p.next_due <= addDaysYmd(today, 7)),
    [prospects, today],
  );
  const seqStats = useMemo(() => Object.entries(SEQUENCES).map(([k, s]) => {
    const mine = prospects.filter((p) => p.sequence === k);
    const contacted = mine.filter((p) => p.current_step > 0 || p.status === 'replied').length;
    const replied = mine.filter((p) => p.status === 'replied').length;
    return { k, name: s.short, contacted, replied, rate: contacted ? Math.round((replied / contacted) * 100) : 0 };
  }), [prospects]);

  // ── actions ──
  const markSent = async (p) => {
    const seq = SEQUENCES[p.sequence];
    const cur = seq.steps[p.current_step];
    const nxt = seq.steps[p.current_step + 1];
    const { data: u } = await supabase.auth.getUser();
    const { error: e1 } = await supabase.from('outreach_log').insert({
      prospect_id: p.id, sequence: p.sequence, step: p.current_step + 1, channel: cur.channel, sent_by: u?.user?.email ?? null,
    });
    if (e1) return setError(e1.message);
    await supabase.from('prospects').update({
      current_step: p.current_step + 1,
      status: nxt ? 'active' : 'finished',
      next_due: nxt ? addDaysYmd(today, nxt.day - cur.day) : p.next_due,
      last_contacted_at: new Date().toISOString(),
    }).eq('id', p.id);
    flash(nxt ? `Logged. Next message to ${p.name} on ${fmtDay(addDaysYmd(today, nxt.day - cur.day))}.` : `Sequence finished for ${p.name}.`);
    load();
  };

  // A reply turns the prospect into a lead in the sales pipeline (or updates the existing one)
  const markReplied = async (p) => {
    setError('');
    const seq = SEQUENCES[p.sequence];
    const note = `Outreach ${seq.short}: replied after step ${p.current_step}`;
    let lead = null;
    if (p.lead_id) lead = (await supabase.from('leads').select('*').eq('id', p.lead_id).maybeSingle()).data;
    if (!lead && p.email) lead = (await supabase.from('leads').select('*').eq('email', p.email).limit(1).maybeSingle()).data;
    if (!lead && p.phone) lead = (await supabase.from('leads').select('*').eq('phone', p.phone).limit(1).maybeSingle()).data;

    if (lead) {
      await supabase.from('leads').update({
        notes: [lead.notes, note].filter(Boolean).join('\n'),
        stage: lead.stage === 'new' ? 'qualified' : lead.stage,
      }).eq('id', lead.id);
    } else {
      const { data: off } = await supabase.from('offerings').select('id, name').ilike('category', '%education%').limit(1).maybeSingle();
      const { data, error: e } = await supabase.from('leads').insert({
        name: p.name, phone: p.phone, email: p.email, organization: p.organization, city: p.city,
        offering_id: off?.id ?? null, interest: off?.name ?? 'Education by XR / VR / AR',
        stage: 'qualified', source: 'outreach', score: 60,
        notes: [note, p.notes].filter(Boolean).join('\n'),
      }).select().single();
      if (e) return setError(e.message);
      lead = data;
    }
    await supabase.from('prospects').update({ status: 'replied', lead_id: lead.id }).eq('id', p.id);
    flash(`${p.name} is now in the Leads pipeline (Qualified). Reply to them personally and invite them to a demo.`);
    load();
  };

  const stop = async (p) => {
    await supabase.from('prospects').update({ status: 'stopped' }).eq('id', p.id);
    flash(`Paused ${p.name}. You can restart from Prospects.`);
    load();
  };

  const optOut = async (p) => {
    if (!confirm(`Mark ${p.name} as opted out? They will never appear in your tasks again.`)) return;
    await supabase.from('prospects').update({
      status: 'opted_out',
      notes: [p.notes, `Asked not to be contacted (${today})`].filter(Boolean).join('\n'),
    }).eq('id', p.id);
    load();
  };

  const remove = async (p) => {
    if (!confirm(`Delete ${p.name} and their outreach history?`)) return;
    await supabase.from('prospects').delete().eq('id', p.id);
    load();
  };

  const openNew = () => {
    const blank = { sequence: 'A', next_due: today, whatsapp_ok: false };
    setOriginal(null);
    setEditing(blank);
  };
  const openEdit = (p) => { setOriginal(p); setEditing({ ...p }); };

  const save = async (e) => {
    e.preventDefault();
    setError('');
    const { id, created_at, updated_at, ...f } = editing;
    f.name = (f.name ?? '').trim();
    if (!f.name) return setError('Name is required.');
    if (!f.next_due) f.next_due = today;
    if (!id) {
      Object.assign(f, { current_step: 0, status: 'active' });
    } else if (original && f.sequence !== original.sequence) {
      // new sequence starts from its first step
      Object.assign(f, { current_step: 0, status: 'active' });
    }
    const res = id ? await supabase.from('prospects').update(f).eq('id', id) : await supabase.from('prospects').insert(f);
    if (res.error) return setError(res.error.message);
    setEditing(null);
    load();
  };

  const onFieldChange = (k, v) => setEditing((prev) => {
    const next = { ...prev, [k]: v };
    if (k === 'role' && !prev.id) next.sequence = defaultSequenceFor(v);
    return next;
  });

  const restart = async (p) => {
    await supabase.from('prospects').update({ status: 'active', next_due: today }).eq('id', p.id);
    load();
  };

  const listed = prospects.filter((p) => filter === 'all' || p.status === filter);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Outreach</h1>
          <p className="muted">Personal, value-first messages to school decision-makers. You send each message yourself; this page tells you who is due and what to say.</p>
        </div>
        <button className="btn primary" onClick={openNew}><Plus size={16} /> Add prospect</button>
      </div>

      <div className="stats">
        <div className="card stat">
          <div className="stat-icon"><CalendarClock size={18} /></div>
          <div className="stat-label">Due today</div>
          <div className="stat-value">{due.length}</div>
          <div className="small muted">{upcoming.length} more in the next 7 days</div>
        </div>
        <div className="card stat">
          <div className="stat-icon"><Send size={18} /></div>
          <div className="stat-label">Sent today</div>
          <div className="stat-value">{sentToday.total}</div>
          <div className={`small ${sentToday.email >= DAILY_EMAIL_LIMIT ? 'danger-text' : 'muted'}`}>
            {sentToday.email} email{sentToday.email === 1 ? '' : 's'}{sentToday.email >= DAILY_EMAIL_LIMIT ? ' — stop for today to avoid spam filters' : ` (limit ${DAILY_EMAIL_LIMIT})`}
          </div>
        </div>
        <div className="card stat">
          <div className="stat-icon"><Users size={18} /></div>
          <div className="stat-label">Active prospects</div>
          <div className="stat-value">{prospects.filter((p) => p.status === 'active').length}</div>
        </div>
        <div className="card stat">
          <div className="stat-icon"><InboxIcon size={18} /></div>
          <div className="stat-label">Replies</div>
          <div className="stat-value">{prospects.filter((p) => p.status === 'replied').length}</div>
          <div className="small muted">Reply rate: {seqStats.map((s) => `${s.name} ${s.contacted ? `${s.rate}%` : '–'}`).join(' · ')}</div>
        </div>
      </div>

      <div className="otabs">
        {[['today', `Today (${due.length})`], ['prospects', `Prospects (${prospects.length})`], ['library', 'Library']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {notice && <div className="onotice">{notice}</div>}
      {error && !editing && <div className="error">{error}</div>}

      {tab === 'today' && (
        <>
          <div className="card oname">
            <label className="field" style={{ margin: 0 }}>
              <span>Your name (used to sign messages)</span>
              <input value={yourName} placeholder="e.g. Sawai Singh" onChange={(e) => { setYourName(e.target.value); saveName(e.target.value); }} />
            </label>
          </div>

          {loading ? <p className="muted">Loading…</p> : due.length === 0 ? (
            <div className="empty">
              Nothing due today. {prospects.length === 0 ? <>Click <b>Add prospect</b> to start your first sequence.</> : 'Check upcoming messages below, or add new prospects.'}
            </div>
          ) : (
            due.map((p) => (
              <TaskCard key={p.id} p={p} yourName={yourName} today={today}
                onSent={markSent} onReplied={markReplied} onStop={stop} onOptOut={optOut} onEdit={openEdit} />
            ))
          )}

          {upcoming.length > 0 && (
            <div className="card">
              <h2 className="card-title">Coming up this week</h2>
              <ul className="list">
                {upcoming.map((p) => {
                  const st = SEQUENCES[p.sequence]?.steps[p.current_step];
                  return (
                    <li key={p.id}>
                      <div><b>{p.name}</b><div className="small muted">{p.organization || '—'} · {SEQUENCES[p.sequence]?.short} step {p.current_step + 1} · {CHANNEL_LABEL[st?.channel]}</div></div>
                      <span className="tag muted-tag">{fmtDay(p.next_due)}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="card orules">
            <h2 className="card-title"><ShieldCheck size={16} className="inline-icon" /> Rules before sending</h2>
            <ul className="steps">
              <li>Stop at once when anyone says no, and click <b>Opted out</b> (India's DPDP Act expects you to honour this).</li>
              <li>WhatsApp only people who gave you their number — tick that box on the prospect first.</li>
              <li>Send LinkedIn requests and messages by hand; automation tools get accounts restricted.</li>
              <li>Email from your own mailbox, up to {DAILY_EMAIL_LIMIT} a day.</li>
            </ul>
          </div>
        </>
      )}

      {tab === 'prospects' && (
        <>
          <div className="toolbar">
            <select value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="all">All statuses</option>
              {Object.entries(STATUS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
            </select>
            <div className="small muted" style={{ alignSelf: 'center' }}>
              {seqStats.map((s) => `${s.name}: ${s.contacted} contacted, ${s.replied} replied`).join(' · ')}
            </div>
          </div>
          {listed.length === 0 ? <div className="empty">No prospects here yet.</div> : (
            <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
              <table className="otable">
                <thead><tr><th>Prospect</th><th>Sequence</th><th>Progress</th><th>Status</th><th>Next due</th><th /></tr></thead>
                <tbody>
                  {listed.map((p) => {
                    const seq = SEQUENCES[p.sequence];
                    const st = STATUS[p.status] ?? STATUS.active;
                    return (
                      <tr key={p.id}>
                        <td><b>{p.name}</b><div className="small muted">{[p.role, p.organization, p.city].filter(Boolean).join(' · ')}</div></td>
                        <td>{seq?.short ?? p.sequence}</td>
                        <td>{Math.min(p.current_step, seq?.steps.length ?? 0)} of {seq?.steps.length ?? '?'} sent</td>
                        <td><span className={`status ${st.cls}`}>{st.label}</span></td>
                        <td>{p.status === 'active' ? fmtDay(p.next_due) : '—'}</td>
                        <td className="otable-actions">
                          {p.status === 'stopped' && <button className="btn sm ghost" onClick={() => restart(p)}>Restart</button>}
                          <button className="icon-btn" title="Edit" onClick={() => openEdit(p)}><Pencil size={15} /></button>
                          <button className="icon-btn" title="Delete" onClick={() => remove(p)}><Trash2 size={15} /></button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === 'library' && (
        <>
          <p className="muted">Copy-ready community posts and LinkedIn DM scripts. Links are filled in with tracking; replace anything in <code>{'{curly brackets}'}</code> before posting.</p>
          {['Community', 'DM flow'].map((g) => (
            <div key={g}>
              <h2 className="card-title" style={{ marginTop: 18 }}>{g === 'Community' ? 'Community posts and replies' : 'LinkedIn DM nurture flow'}</h2>
              <div className="grid-cards">
                {LIBRARY.filter((l) => l.group === g).map((l) => {
                  const text = fillLinks(l.text, g === 'Community' ? 'community' : 'dm');
                  return (
                    <div key={l.title} className="card item-card">
                      <span className="tag muted-tag" style={{ alignSelf: 'flex-start' }}>{l.where}</span>
                      <h3>{l.title}</h3>
                      <pre className="omsg small-pre">{text}</pre>
                      <div className="card-actions"><CopyBtn text={text} label="Copy" /></div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </>
      )}

      {editing && (
        <Modal wide title={editing.id ? `Edit ${editing.name || 'prospect'}` : 'Add prospect'} onClose={() => setEditing(null)}
          footer={<>
            <button className="btn ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn primary" form="prospect-form">Save</button>
          </>}>
          <form id="prospect-form" className="form-grid" onSubmit={save}>
            {prospectFields.map((f) => (
              <Field key={f.key} field={f} value={editing[f.key]} onChange={onFieldChange} />
            ))}
            {editing.id && original && editing.sequence !== original.sequence && (
              <div className="owarn" style={{ gridColumn: '1 / -1' }}><AlertTriangle size={14} /> Changing the sequence restarts it from step 1.</div>
            )}
            {error && <div className="error">{error}</div>}
          </form>
        </Modal>
      )}
    </div>
  );
}
