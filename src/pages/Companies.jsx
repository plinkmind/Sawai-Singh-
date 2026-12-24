// Settings → Companies (only the owner of PlinkMind Sales).
// Create a customer company with a login, see every company, pause or resume one, reset its password.
// Each company gets a fresh, empty workspace. It works with the owner's AI (up to a daily limit; the key
// is never shown to it) and connects its own Brevo. Its automation starts by itself after setup (037).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Briefcase, Plus, KeyRound, PauseCircle, PlayCircle, Copy, RefreshCw, Sparkles } from 'lucide-react';
import { invokeFn } from '../components/AutopilotSettings';
import Modal from '../components/Modal';
import { fmtDateTime, timeAgo } from '../lib/supabase';

// a starting password that is easy to read out on the phone: letters + digits, no look-alikes
function newPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
  const num = '23456789';
  const pick = (set, n) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => set[x % set.length]).join('');
  return `${pick(abc, 6)}-${pick(num, 4)}-${pick(abc, 4)}`;
}

const DEFAULT_LIMIT = 300;

// "use my AI" + daily limit, in both the New company and the AI windows
function AiFields({ v, set }) {
  return (
    <>
      <label className="check"><input type="checkbox" checked={v.shared_ai} onChange={(e) => set({ ...v, shared_ai: e.target.checked })} /> <span>Works with my AI key</span></label>
      {v.shared_ai && (
        <label className="field"><span>AI requests per day, at most</span>
          <input type="number" min={0} max={100000} step={1} required value={v.ai_daily_limit} onChange={(e) => set({ ...v, ai_daily_limit: e.target.value })} />
          <small className="muted">Protects your AI account. Searching uses at most 70% of it, so chats and replies always have some left.</small>
        </label>
      )}
      <p className="small muted">They never see your key.{v.shared_ai ? '' : ' Without it they need their own AI key, or work with simple rules.'}</p>
    </>
  );
}

// what a customer company still has to do
function SetupCell({ c }) {
  const s = c.setup;
  if (c.is_owner || !s) return <span className="muted">—</span>;
  const missing = [!s.website && 'website', !s.offerings && 'offerings', !s.email && 'email'].filter(Boolean);
  return missing.length
    ? <span className="small muted">Needs {missing.join(', ')}</span>
    : <span className="small">{c.agents_state === 'running' ? 'Running' : c.agents_state === 'paused' ? 'Paused by them' : s.auto_start ? 'Starting…' : 'Not started'}</span>;
}

export default function Companies() {
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const [creating, setCreating] = useState(null); // form values
  const [handover, setHandover] = useState(null); // login details to copy and send
  const [resetting, setResetting] = useState(null); // { company, password }
  const [plan, setPlan] = useState(null); // { company, shared_ai, ai_daily_limit }

  const load = () => invokeFn('notify', { action: 'owner_companies' })
    .then((r) => { setList(r.companies ?? []); setErr(''); })
    .catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const flash = (t) => { setMsg(t); setTimeout(() => setMsg(''), 5000); };

  const create = async (e) => {
    e.preventDefault();
    setBusy('create'); setErr('');
    try {
      const r = await invokeFn('notify', { action: 'owner_create_company', ...creating });
      setHandover({ company: r.company, email: r.email, password: creating.password });
      if (r.warning) setErr(r.warning);
      setCreating(null);
      load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy('');
    }
  };

  const toggle = async (c) => {
    const active = !!c.disabled_at;
    if (!active && !window.confirm(`Pause ${c.name}? Nobody there can sign in, and their bot and searches stop. Their data is kept, and you can resume them any time.`)) return;
    setBusy(c.id);
    try {
      const r = await invokeFn('notify', { action: 'owner_set_company_active', org_id: c.id, active });
      flash(`${c.name} is ${active ? 'active again' : 'paused'}.${r.warning ? ` ${r.warning}` : ''}`);
      load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy('');
    }
  };

  const savePlan = async (e) => {
    e.preventDefault();
    setBusy('plan'); setErr('');
    try {
      await invokeFn('notify', { action: 'owner_set_plan', org_id: plan.company.id, shared_ai: plan.shared_ai, ai_daily_limit: plan.ai_daily_limit });
      flash(`Saved for ${plan.company.name}.`);
      setPlan(null);
      load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy('');
    }
  };

  const reset = async (e) => {
    e.preventDefault();
    setBusy('reset'); setErr('');
    try {
      const r = await invokeFn('notify', { action: 'owner_reset_password', org_id: resetting.company.id, password: resetting.password });
      setHandover({ company: resetting.company.name, email: r.email, password: resetting.password, reset: true });
      setResetting(null);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy('');
    }
  };

  const ownerAi = list?.find((c) => c.is_owner)?.setup?.ai;

  const loginText = (h) => `Your PlinkMind Sales login for ${h.company}\n\nOpen: ${window.location.origin}\nEmail: ${h.email}\nPassword: ${h.password}\n\nAfter signing in, change the password: click your picture (top right) → Change my password.${h.reset ? '' : '\n\nThen open Settings and add three things: your website, what you sell, and your Brevo account. After that the automation starts by itself.'}`;
  const copy = (t) => navigator.clipboard?.writeText(t).then(() => flash('Copied. Send it to them privately (not in a group chat).'), () => {});

  return (
    <div className="page wide">
      <div className="page-head">
        <div>
          <h1><Briefcase size={22} className="inline-icon" /> Companies</h1>
          <p className="muted">Each company gets its own empty workspace. It works with your AI key; the company adds its website, offerings and Brevo account, and its automation starts by itself. Only you see this page.</p>
        </div>
        <div className="row">
          <button className="btn" onClick={load} title="Refresh"><RefreshCw size={15} /></button>
          <button className="btn primary" onClick={() => setCreating({ company: '', name: '', email: '', password: newPassword(), shared_ai: true, ai_daily_limit: DEFAULT_LIMIT })}><Plus size={15} /> New company</button>
        </div>
      </div>

      {list && !ownerAi && (
        <div className="owarn small">Your own AI is not set up yet, so there is nothing to share. Add it in <Link className="link" to="/settings/knowledge#autopilot">Bot knowledge → Autopilot</Link>.</div>
      )}
      {err && <div className="error">{err}</div>}
      {msg && <p className="small" style={{ color: '#15803d' }}>{msg}</p>}

      {!list ? <div className="muted">Loading…</div> : (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-scroll">
            <table className="otable">
              <thead>
                <tr><th>Company</th><th>Admin</th><th>Team</th><th>Leads</th><th>Opportunities</th><th>AI today</th><th>Setup</th><th>Last sign-in</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.id} style={c.disabled_at ? { opacity: 0.6 } : undefined}>
                    <td title={`Created ${fmtDateTime(c.created_at)}`}><b>{c.name}</b>{c.is_owner && <span className="tag" style={{ marginLeft: 6 }}>You</span>}</td>
                    <td>{c.admin_name ? <>{c.admin_name}<br /></> : null}<span className="small muted">{c.admin_email ?? '—'}</span></td>
                    <td>{c.team}</td>
                    <td>{c.leads}</td>
                    <td>{c.opportunities}</td>
                    <td className="small">{c.is_owner ? <span className="muted">—</span> : c.setup?.ai === 'own' ? 'Own key' : c.shared_ai ? <span className={c.setup && c.setup.ai_used >= c.setup.ai_limit * 0.9 ? 'warn-text' : ''}>{c.setup?.ai_used ?? 0} / {c.setup?.ai_limit ?? '—'}</span> : 'Off'}</td>
                    <td><SetupCell c={c} /></td>
                    <td title={c.last_sign_in ? fmtDateTime(c.last_sign_in) : ''}>{c.last_sign_in ? timeAgo(c.last_sign_in) : <span className="muted">never</span>}</td>
                    <td>{c.disabled_at ? <span className="tag warn-tag">Paused</span> : <span className="tag">Active</span>}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {!c.is_owner && (
                        <>
                          <button className="btn sm" disabled={!!busy} onClick={() => setPlan({ company: c, shared_ai: c.shared_ai, ai_daily_limit: c.setup?.ai_limit ?? DEFAULT_LIMIT })} title="Your AI key and the daily limit"><Sparkles size={14} /> AI</button>{' '}
                          <button className="btn sm" disabled={!!busy} onClick={() => setResetting({ company: c, password: newPassword() })} title="New password for the company admin"><KeyRound size={14} /> Password</button>{' '}
                          <button className="btn sm" disabled={!!busy} onClick={() => toggle(c)}>
                            {c.disabled_at ? <><PlayCircle size={14} /> Resume</> : <><PauseCircle size={14} /> Pause</>}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {creating && (
        <Modal title="New company" onClose={() => setCreating(null)}
          footer={<><button className="btn ghost" type="button" onClick={() => setCreating(null)}>Cancel</button><button className="btn primary" form="new-company" disabled={busy === 'create'}>{busy === 'create' ? 'Creating…' : 'Create company'}</button></>}>
          <form id="new-company" onSubmit={create}>
            <label className="field"><span>Company name</span>
              <input required maxLength={80} value={creating.company} onChange={(e) => setCreating({ ...creating, company: e.target.value })} placeholder="Acme Technologies" /></label>
            <label className="field"><span>Admin's name</span>
              <input maxLength={80} value={creating.name} onChange={(e) => setCreating({ ...creating, name: e.target.value })} placeholder="Ravi Kumar" /></label>
            <label className="field"><span>Admin's email (their login)</span>
              <input type="email" required value={creating.email} onChange={(e) => setCreating({ ...creating, email: e.target.value })} placeholder="ravi@acme.com" /></label>
            <label className="field"><span>Starting password</span>
              <div className="row" style={{ gap: 6 }}>
                <input required minLength={10} value={creating.password} onChange={(e) => setCreating({ ...creating, password: e.target.value })} style={{ flex: 1, fontFamily: 'monospace' }} />
                <button type="button" className="btn sm" onClick={() => setCreating({ ...creating, password: newPassword() })}>New</button>
              </div>
            </label>
            <AiFields v={creating} set={setCreating} />
            <p className="small muted">They sign in straight away (no confirmation email) and should change the password after the first sign-in.</p>
          </form>
        </Modal>
      )}

      {plan && (
        <Modal title={`AI for ${plan.company.name}`} onClose={() => setPlan(null)}
          footer={<><button className="btn ghost" type="button" onClick={() => setPlan(null)}>Cancel</button><button className="btn primary" form="ai-plan" disabled={busy === 'plan'}>{busy === 'plan' ? 'Saving…' : 'Save'}</button></>}>
          <form id="ai-plan" onSubmit={savePlan}><AiFields v={plan} set={setPlan} /></form>
        </Modal>
      )}

      {resetting && (
        <Modal title={`New password for ${resetting.company.name}`} onClose={() => setResetting(null)}
          footer={<><button className="btn ghost" type="button" onClick={() => setResetting(null)}>Cancel</button><button className="btn primary" form="reset-pw" disabled={busy === 'reset'}>{busy === 'reset' ? 'Saving…' : 'Set password'}</button></>}>
          <form id="reset-pw" onSubmit={reset}>
            <p className="small muted">For the company admin ({resetting.company.admin_email}). Their old password stops working.</p>
            <label className="field"><span>New password</span>
              <input required minLength={10} value={resetting.password} onChange={(e) => setResetting({ ...resetting, password: e.target.value })} style={{ fontFamily: 'monospace' }} /></label>
          </form>
        </Modal>
      )}

      {handover && (
        <Modal title={handover.reset ? 'Password changed' : `${handover.company} is ready`} onClose={() => setHandover(null)}
          footer={<><button className="btn" type="button" onClick={() => copy(loginText(handover))}><Copy size={15} /> Copy login details</button><button className="btn primary" type="button" onClick={() => setHandover(null)}>Done</button></>}>
          <p>Send these login details to them privately. The password isn't shown again.</p>
          <pre className="card" style={{ whiteSpace: 'pre-wrap', fontSize: 13, margin: 0 }}>{loginText(handover)}</pre>
        </Modal>
      )}
    </div>
  );
}
