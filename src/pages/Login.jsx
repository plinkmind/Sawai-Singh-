import { useState } from 'react';
import { supabase } from '../lib/supabase';
import Logo from '../components/Logo';

// Sign in. There is no "Create account": the owner of PlinkMind Sales creates each company's
// login on Settings → Companies, and company admins add their staff on Settings → Team.
export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    if (error) {
      setError(/banned/i.test(error.message)
        ? "Your company's access is paused. Contact PlinkMind to turn it back on."
        : /invalid login/i.test(error.message) ? 'Wrong email or password.' : error.message);
    }
    setBusy(false);
  };

  return (
    <div className="center-screen login-bg">
      <form className="card narrow" onSubmit={submit}>
        <div className="brand" style={{ padding: 0, marginBottom: 20 }}>
          <Logo size={36} />
          <div>
            <div className="brand-name" style={{ color: 'var(--text)' }}>PlinkMind</div>
            <div className="brand-sub">AI Sales Platform</div>
          </div>
        </div>
        <h2 style={{ margin: '0 0 4px' }}>Sign in</h2>
        <p className="muted" style={{ marginTop: 0 }}>Use the login PlinkMind or your company admin gave you.</p>
        <label className="field">
          <span>Email</span>
          <input type="email" required value={email} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username"
            onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" required value={password} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <div className="error">{error}</div>}
        <button className="btn primary full" disabled={busy}>{busy ? 'One moment…' : 'Sign in'}</button>
        <p className="small muted" style={{ textAlign: 'center', marginBottom: 0 }}>
          No login yet? Ask PlinkMind for one for your company.
        </p>
      </form>
    </div>
  );
}
