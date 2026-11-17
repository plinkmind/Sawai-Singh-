// Settings → Clear data: delete this organisation's data and start fresh. Admins only.
// The deleting is done by the database (clear_org_data in 027_health_cleardata.sql), which
// checks again that the person is an admin and that DELETE was typed.
import { useEffect, useState } from 'react';
import { Trash2, AlertTriangle, Loader2, CheckCircle2, ShieldCheck } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useTeam } from '../lib/team';

// what is counted before deleting, so the admin sees what will go
const COUNTS = [
  ['leads', 'Leads'], ['opportunities', 'Opportunities'], ['conversations', 'Chats'], ['calls', 'Meetings'],
  ['alerts', 'Alerts'], ['email_log', 'Email log'], ['agent_activity', 'Agent activity log'],
];
const SETUP = [['offerings', 'Offerings'], ['opportunity_sources', 'Sources'], ['prospect_searches', 'Organisation lists'], ['faqs', 'FAQs']];

export default function ClearData() {
  const { reload } = useTeam();
  const [counts, setCounts] = useState(null);
  const [setup, setSetup] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);

  const count = async () => {
    const all = await Promise.all([...COUNTS, ...SETUP].map(async ([t]) => {
      const { count: n } = await supabase.from(t).select('*', { count: 'exact', head: true });
      return [t, n ?? 0];
    }));
    setCounts(Object.fromEntries(all));
  };
  useEffect(() => { count(); }, []);

  const clear = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    const { data, error: err } = await supabase.rpc('clear_org_data', { p_confirm: typed.trim(), p_reset_setup: setup });
    setBusy(false);
    if (err) {
      setError(/function .*does not exist|could not find the function/i.test(err.message) ? 'One database update is missing: run supabase/migrations/027_health_cleardata.sql in Supabase, then try again.' : err.message);
      return;
    }
    setDone(Object.values(data ?? {}).reduce((a, b) => a + Number(b || 0), 0));
    setTyped('');
    await reload();
    count();
  };

  const n = (t) => (counts ? counts[t] : '…');

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1><Trash2 size={22} className="inline-icon" /> Clear data</h1>
          <p className="muted">Delete everything the app has collected and start fresh, for example after testing.</p>
        </div>
      </div>

      {done !== null && (
        <div className="onotice"><CheckCircle2 size={15} className="inline-icon" /> Deleted {done} records. The automation was stopped; start it again in Automation when you are ready.</div>
      )}

      <form className="card danger-card" onSubmit={clear}>
        <h2 className="card-title"><AlertTriangle size={16} className="inline-icon" /> This cannot be undone</h2>
        <p className="small">Before you continue, consider downloading what you want to keep (Leads and Opportunities have an export).</p>

        <div className="p-label">Always deleted</div>
        <ul className="clear-list">
          {COUNTS.map(([t, label]) => <li key={t}><span>{label}</span><b>{n(t)}</b></li>)}
          <li><span>Organisation list results, outreach log, agent tasks and reports</span><b>all</b></li>
        </ul>

        <label className="check" style={{ marginTop: 12 }}>
          <input type="checkbox" checked={setup} onChange={(e) => setSetup(e.target.checked)} />
          <span><b>Also delete the setup</b>: {SETUP.map(([t, label]) => `${label} (${n(t)})`).join(', ')}, events, and what was read from your website. You will then set up the Business profile again.</span>
        </label>

        <p className="small muted"><ShieldCheck size={13} className="inline-icon" /> Always kept: your account and team, settings and saved keys, and the “do not contact” list, so people who asked not to be contacted stay protected.</p>

        <label className="field" style={{ maxWidth: 360 }}>
          <span>Type <b>DELETE</b> to confirm</span>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" aria-describedby="clear-help" />
          <small id="clear-help" className="muted">The automation is stopped first, so nothing new is written while deleting.</small>
        </label>
        {error && <div className="error">{error}</div>}
        <button className="btn danger" disabled={busy || typed.trim() !== 'DELETE'}>
          {busy ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />} {setup ? 'Delete all data and the setup' : 'Delete all data'}
        </button>
      </form>
    </div>
  );
}
