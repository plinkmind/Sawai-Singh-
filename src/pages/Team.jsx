import { useEffect, useState } from 'react';
import { UserPlus, Users, Shuffle, ShieldCheck, Flame, Trophy } from 'lucide-react';
import { supabase, inr } from '../lib/supabase';
import { useTeam, initials, avatarColor } from '../lib/team';
import { invokeFn } from '../components/AutopilotSettings';
import Modal from '../components/Modal';

export default function Team() {
  const { members, me, reload, rolesOn } = useTeam();
  const [load, setLoad] = useState({});
  const [autoAssign, setAutoAssign] = useState(false);
  const [msg, setMsg] = useState('');
  const [inviting, setInviting] = useState(null);
  const [busy, setBusy] = useState('');

  const loadStats = async () => {
    const [{ data: rows }, { data: s }] = await Promise.all([
      supabase.rpc('team_load'),
      supabase.from('bot_settings').select('auto_assign_leads').eq('id', 1).maybeSingle(),
    ]);
    setLoad(Object.fromEntries((rows ?? []).map((r) => [r.email, r])));
    setAutoAssign(!!s?.auto_assign_leads);
  };
  useEffect(() => { loadStats(); }, []);

  const flash = (t) => { setMsg(t); setTimeout(() => setMsg(''), 4000); };

  const update = async (m, patch) => {
    if (m.user_id === me?.user_id && (patch.role === 'rep' || patch.active === false)) {
      const admins = members.filter((x) => x.role === 'admin' && x.active);
      if (admins.length <= 1) return flash('You are the only admin. Make someone else an admin first.');
      if (!confirm('This removes your own admin rights. Continue?')) return;
    }
    const { error } = await supabase.from('team_members').update(patch).eq('user_id', m.user_id);
    if (error) flash(error.message);
    reload();
  };

  const toggleAutoAssign = async () => {
    const next = !autoAssign;
    setAutoAssign(next);
    const { error } = await supabase.from('bot_settings').update({ auto_assign_leads: next }).eq('id', 1);
    if (error) { setAutoAssign(!next); flash(error.message); }
    else flash(next ? 'New leads are now shared out automatically.' : 'New leads stay unassigned until someone picks them up.');
  };

  const invite = async (e) => {
    e.preventDefault();
    setBusy('invite');
    try {
      const r = await invokeFn('notify', { action: 'invite_member', ...inviting });
      setInviting(null);
      flash(`Invite sent to ${r.email}. They get an email to set their password.`);
      reload();
    } catch (err) {
      setInviting((p) => ({ ...p, error: err.message }));
    } finally { setBusy(''); }
  };

  if (!rolesOn) {
    return (
      <div className="page">
        <h1>Team</h1>
        <div className="card narrow">
          <p>Run <code>supabase/migrations/020_team_roles.sql</code> in Supabase → SQL Editor to turn on team roles and lead sharing.</p>
          <p className="small muted">Everyone who already has a login becomes an admin, so nobody loses access.</p>
        </div>
      </div>
    );
  }

  const inRotation = members.filter((m) => m.active && m.auto_assign);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Team</h1>
          <p className="muted">Who can sign in, what they may change, and who gets new leads.</p>
        </div>
        <div className="row">
          {msg && <span className="small muted">{msg}</span>}
          <button className="btn primary" onClick={() => setInviting({ email: '', name: '', role: 'rep' })}><UserPlus size={16} /> Invite</button>
        </div>
      </div>

      <div className="two-col">
        <div className="card">
          <h2 className="card-title"><Shuffle size={16} className="inline-icon" /> Share new leads automatically</h2>
          <label className="switch">
            <input type="checkbox" checked={autoAssign} onChange={toggleAutoAssign} />
            {autoAssign ? 'On' : 'Off'}
          </label>
          <p className="small muted" style={{ marginTop: 10 }}>
            {autoAssign
              ? inRotation.length
                ? `Each new lead (chatbot, Autopilot or added by hand) goes to the next person in turn: ${inRotation.map((m) => m.name || m.email.split('@')[0]).join(', ')}. They get an alert.`
                : 'Nobody is in the rotation yet — tick "Gets new leads" for at least one person below.'
              : 'New leads stay unassigned. Anyone can pick one up with "Assign to me" on the Leads page.'}
          </p>
        </div>
        <div className="card">
          <h2 className="card-title"><ShieldCheck size={16} className="inline-icon" /> Roles</h2>
          <p className="small" style={{ margin: '0 0 6px' }}><b>Admin</b> — everything, including Setup pages, Sources, this page, and deleting leads.</p>
          <p className="small" style={{ margin: 0 }}><b>Rep</b> — Dashboard, Opportunities, Leads, AI Conversations, Meetings, Insights and Email performance. Can't see Automation, change setup or delete leads.</p>
        </div>
      </div>

      <div className="card">
        <h2 className="card-title"><Users size={16} className="inline-icon" /> Members ({members.length})</h2>
        <div className="table-scroll">
          <table className="otable team-table">
            <thead>
              <tr>
                <th>Person</th><th>Role</th><th>Gets new leads</th><th>Open leads</th><th>Won (30 days)</th><th>Access</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const l = load[m.email?.toLowerCase()] ?? {};
                return (
                  <tr key={m.user_id} className={m.active ? '' : 'muted-row'}>
                    <td>
                      <div className="person">
                        <span className="avatar" style={{ background: avatarColor(m.email) }}>{initials(m.name || m.email)}</span>
                        <div>
                          <input className="inline-input" defaultValue={m.name ?? ''} placeholder="Add a name"
                            onBlur={(e) => e.target.value.trim() !== (m.name ?? '') && update(m, { name: e.target.value.trim() || null })} />
                          <div className="small muted">{m.email}{m.user_id === me?.user_id ? ' · you' : ''}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <select value={m.role} onChange={(e) => update(m, { role: e.target.value })} style={{ width: 'auto' }}>
                        <option value="admin">Admin</option>
                        <option value="rep">Rep</option>
                      </select>
                    </td>
                    <td>
                      <label className="switch"><input type="checkbox" checked={m.auto_assign} disabled={!m.active} onChange={() => update(m, { auto_assign: !m.auto_assign })} /></label>
                    </td>
                    <td>
                      {Number(l.open_leads ?? 0)}
                      {Number(l.hot_leads ?? 0) > 0 && <span className="temp hot inline-temp"><Flame size={11} /> {l.hot_leads}</span>}
                    </td>
                    <td>
                      {Number(l.won_30d ?? 0) > 0
                        ? <><Trophy size={12} className="inline-icon" /> {l.won_30d} · {inr(l.won_value_30d)}</>
                        : <span className="muted">—</span>}
                    </td>
                    <td>
                      <label className="switch">
                        <input type="checkbox" checked={m.active} onChange={() => update(m, { active: !m.active })} />
                        {m.active ? 'On' : 'Off'}
                      </label>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>
          Turning access off stops someone signing in to anything right away; their leads stay assigned to them until you move them (Leads → select → Assign).
        </p>
      </div>

      {inviting && (
        <Modal title="Invite a team member" onClose={() => setInviting(null)}
          footer={<>
            <button className="btn ghost" type="button" onClick={() => setInviting(null)}>Cancel</button>
            <button className="btn primary" form="invite-form" disabled={busy === 'invite'}>{busy === 'invite' ? 'Sending…' : 'Send invite'}</button>
          </>}>
          <form id="invite-form" className="form-grid" onSubmit={invite}>
            <label className="field"><span>Email</span>
              <input type="email" required value={inviting.email} onChange={(e) => setInviting((p) => ({ ...p, email: e.target.value }))} placeholder="name@yourcompany.com" />
            </label>
            <label className="field"><span>Name</span>
              <input value={inviting.name} onChange={(e) => setInviting((p) => ({ ...p, name: e.target.value }))} placeholder="Ravi Kumar" />
            </label>
            <label className="field"><span>Role</span>
              <select value={inviting.role} onChange={(e) => setInviting((p) => ({ ...p, role: e.target.value }))}>
                <option value="rep">Rep</option>
                <option value="admin">Admin</option>
              </select>
            </label>
            <p className="small muted" style={{ gridColumn: '1 / -1', margin: 0 }}>
              Supabase emails them a link to set a password. If the link opens the wrong site, set <b>Site URL</b> in Supabase → Authentication → URL Configuration to your app address.
            </p>
            {inviting.error && <div className="error" style={{ gridColumn: '1 / -1' }}>{inviting.error}</div>}
          </form>
        </Modal>
      )}
    </div>
  );
}
