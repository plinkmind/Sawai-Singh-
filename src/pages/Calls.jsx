import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PhoneCall, Plus, Phone, Mail, MessagesSquare, Check, X, Clock, BellRing, CalendarClock, Bell, Video } from 'lucide-react';
import { supabase, timeAgo } from '../lib/supabase';
import Modal from '../components/Modal';
import { Field } from '../components/CrudPage';

const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const dayLabel = (iso) => {
  const d = new Date(iso);
  const today = new Date();
  const tmr = new Date(); tmr.setDate(today.getDate() + 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === tmr.toDateString()) return 'Tomorrow';
  return d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' });
};
const untilText = (iso) => {
  const m = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  if (m < -1) return `${-m} min ago`;
  if (m <= 1) return 'now';
  if (m < 60) return `in ${m} min`;
  if (m < 24 * 60) return `in ${Math.floor(m / 60)} h ${m % 60} min`;
  const d = Math.round(m / 1440);
  return `in ${d} day${d === 1 ? '' : 's'}`;
};

const callFields = [
  { key: 'name', label: 'Name', required: true },
  { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email', type: 'email' },
  { key: 'organization', label: 'Organisation' },
  { key: 'topic', label: 'About' },
  { key: 'scheduled_at', label: 'When', type: 'datetime', required: true },
  { key: 'notes', label: 'Notes', type: 'textarea', rows: 2 },
];

function CallCard({ c, onStatus, onReschedule }) {
  const [moving, setMoving] = useState(false);
  const [when, setWhen] = useState(toLocalInput(c.scheduled_at));
  const soon = c.scheduled_at && new Date(c.scheduled_at).getTime() - Date.now() < 30 * 60000 && c.status === 'scheduled';
  return (
    <div className={`card call ${soon ? 'soon' : ''}`}>
      <div className="call-time">
        {c.scheduled_at ? <><b>{fmtTime(c.scheduled_at)}</b><span className={`small ${soon ? 'danger-text' : 'muted'}`}>{untilText(c.scheduled_at)}</span></>
          : <><b className="small">No time yet</b><span className="small muted">asked: “{c.requested_time}”</span></>}
      </div>
      <div className="call-body">
        <div className="call-who"><b>{c.name || 'Unnamed'}</b>{c.organization && <span className="muted"> · {c.organization}</span>}</div>
        {c.topic && <div className="small muted">{c.topic}</div>}
        <div className="call-links">
          {c.phone && <a className="btn sm primary" href={`tel:${c.phone}`}><Phone size={14} /> {c.phone}</a>}
          {c.meet_url && <a className="btn sm" href={c.meet_url} target="_blank" rel="noreferrer"><Video size={14} /> Join video call</a>}
          {c.email && <a className="btn sm" href={`mailto:${c.email}`}><Mail size={14} /> Email</a>}
          {c.conversation_id && <Link className="btn sm" to={`/conversations?c=${c.conversation_id}`}><MessagesSquare size={14} /> Chat</Link>}
        </div>
        {c.notes && <div className="small muted" style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>{c.notes}</div>}
        {(moving || !c.scheduled_at) && c.status !== 'done' && (
          <div className="row" style={{ marginTop: 8 }}>
            <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} style={{ width: 'auto' }} />
            <button className="btn sm primary" disabled={!when} onClick={() => { onReschedule(c, new Date(when).toISOString()); setMoving(false); }}>
              <CalendarClock size={14} /> {c.scheduled_at ? 'Move call' : 'Set time'}
            </button>
          </div>
        )}
      </div>
      {['scheduled', 'requested'].includes(c.status) ? (
        <div className="call-actions">
          {c.status === 'scheduled' && <button className="btn sm" onClick={() => onStatus(c, 'done')}><Check size={14} /> Done</button>}
          {c.status === 'scheduled' && <button className="btn sm ghost" onClick={() => onStatus(c, 'missed')}>Missed</button>}
          {c.scheduled_at && <button className="btn sm ghost" onClick={() => setMoving((m) => !m)}><Clock size={14} /> Reschedule</button>}
          <button className="btn sm ghost danger" onClick={() => onStatus(c, 'cancelled')}><X size={14} /> Cancel</button>
        </div>
      ) : (
        <span className={`status ${c.status === 'done' ? 'replied' : 'closed'}`}>{c.status}</span>
      )}
    </div>
  );
}

export default function Calls() {
  const [calls, setCalls] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  const [, tick] = useState(0);

  const load = async () => {
    const since = new Date(Date.now() - 14 * 86400000).toISOString();
    const [{ data, error }, { data: al }] = await Promise.all([
      supabase.from('calls').select('*').or(`status.eq.requested,status.eq.scheduled,scheduled_at.gte."${since}"`).order('scheduled_at', { ascending: true, nullsFirst: true }).limit(300),
      supabase.from('alerts').select('*').order('created_at', { ascending: false }).limit(8),
    ]);
    if (error) setError(error.message.includes('calls') ? 'Run supabase/migrations/005_finder_calls.sql in Supabase first.' : error.message);
    setCalls(data ?? []);
    setAlerts(al ?? []);
  };

  useEffect(() => {
    load();
    const ch = supabase.channel('calls-page')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'calls' }, load)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'alerts' }, load)
      .subscribe();
    const t = setInterval(() => tick((x) => x + 1), 30000); // refresh "in X min"
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, []);

  const now = Date.now();
  const requested = calls.filter((c) => c.status === 'requested');
  const upcoming = calls.filter((c) => c.status === 'scheduled' && new Date(c.scheduled_at).getTime() >= now - 30 * 60000);
  const overdue = calls.filter((c) => c.status === 'scheduled' && new Date(c.scheduled_at).getTime() < now - 30 * 60000);
  const past = calls.filter((c) => ['done', 'missed', 'cancelled'].includes(c.status)).reverse().slice(0, 20);
  const groups = useMemo(() => {
    const g = new Map();
    for (const c of upcoming) {
      const k = dayLabel(c.scheduled_at);
      if (!g.has(k)) g.set(k, []);
      g.get(k).push(c);
    }
    return [...g.entries()];
  }, [upcoming]);
  const unread = alerts.filter((a) => !a.read);

  // keep Google Calendar in step (does nothing when Google Calendar isn't set up)
  const syncCalendar = (id) => supabase.functions.invoke('autopilot', { body: { action: 'calendar_sync_call', call_id: id } }).catch(() => {});

  const setStatus = async (c, status) => {
    await supabase.from('calls').update({ status }).eq('id', c.id);
    if (status === 'cancelled') syncCalendar(c.id);
    if (status === 'done' && c.lead_id) {
      const { data: lead } = await supabase.from('leads').select('notes').eq('id', c.lead_id).maybeSingle();
      await supabase.from('leads').update({ notes: [lead?.notes, `Call done ${new Date().toLocaleDateString('en-IN')}`].filter(Boolean).join('\n') }).eq('id', c.lead_id);
    }
    load();
  };
  const reschedule = async (c, iso) => {
    await supabase.from('calls').update({ scheduled_at: iso, status: 'scheduled', reminder_sent: false }).eq('id', c.id);
    syncCalendar(c.id);
    load();
  };
  const markAllRead = async () => {
    await supabase.from('alerts').update({ read: true }).eq('read', false);
    load();
  };
  const save = async (e) => {
    e.preventDefault();
    setError('');
    const { id, ...f } = editing;
    const { data: added, error } = await supabase.from('calls').insert({ ...f, status: 'scheduled', booked_via: 'manual' }).select('id').single();
    if (error) return setError(error.message);
    if (added?.id) syncCalendar(added.id);
    setEditing(null);
    load();
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1><PhoneCall size={22} className="inline-icon" /> Meetings</h1>
          <p className="muted">Calls booked by the chatbot or your team. You get an alert when a call is booked and 30 minutes before it.</p>
        </div>
        <div className="row">
          {perm === 'default' && (
            <button className="btn" onClick={async () => setPerm(await Notification.requestPermission())}><BellRing size={16} /> Turn on desktop alerts</button>
          )}
          <button className="btn primary" onClick={() => setEditing({})}><Plus size={16} /> Add call</button>
        </div>
      </div>

      {error && !editing && <div className="error">{error}</div>}

      {alerts.length > 0 && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 className="card-title" style={{ margin: 0 }}><Bell size={16} className="inline-icon" /> Recent alerts {unread.length > 0 && <span className="nav-badge" style={{ marginLeft: 6 }}>{unread.length}</span>}</h2>
            {unread.length > 0 && <button className="link-btn" onClick={markAllRead}>Mark all read</button>}
          </div>
          <ul className="list" style={{ marginBottom: 0 }}>
            {alerts.map((a) => (
              <li key={a.id} className={a.read ? '' : 'alert-unread'}>
                <div><b>{a.title}</b>{a.body && <div className="small muted" style={{ whiteSpace: 'pre-wrap' }}>{a.body}</div>}</div>
                <span className="small muted">{timeAgo(a.created_at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {requested.length > 0 && (
        <>
          <h2 className="section-title">Needs a time ({requested.length})</h2>
          {requested.map((c) => <CallCard key={c.id} c={c} onStatus={setStatus} onReschedule={reschedule} />)}
        </>
      )}

      {overdue.length > 0 && (
        <>
          <h2 className="section-title danger-text">Not marked yet ({overdue.length})</h2>
          {overdue.map((c) => <CallCard key={c.id} c={c} onStatus={setStatus} onReschedule={reschedule} />)}
        </>
      )}

      {groups.length === 0 && requested.length === 0 && overdue.length === 0 && (
        <div className="empty">No upcoming calls. When a visitor books a call in the chatbot, it appears here.</div>
      )}
      {groups.map(([day, list]) => (
        <div key={day}>
          <h2 className="section-title">{day}</h2>
          {list.map((c) => <CallCard key={c.id} c={c} onStatus={setStatus} onReschedule={reschedule} />)}
        </div>
      ))}

      {past.length > 0 && (
        <>
          <h2 className="section-title muted">Past calls</h2>
          {past.map((c) => <CallCard key={c.id} c={c} onStatus={setStatus} onReschedule={reschedule} />)}
        </>
      )}

      {editing && (
        <Modal title="Add call" onClose={() => setEditing(null)}
          footer={<>
            <button className="btn ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn primary" form="call-form">Save</button>
          </>}>
          <form id="call-form" onSubmit={save}>
            {callFields.map((f) => <Field key={f.key} field={f} value={editing[f.key]} onChange={(k, v) => setEditing((p) => ({ ...p, [k]: v }))} />)}
            {error && <div className="error">{error}</div>}
          </form>
        </Modal>
      )}
    </div>
  );
}
