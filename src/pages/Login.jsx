import { useState } from 'react';
import { supabase } from '../lib/supabase';
import Logo from '../components/Logo';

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
    if (error) setError(error.message);
    setBusy(false);
  };

  return (
    <div className="center-screen login-bg">
      <form className="card narrow" onSubmit={submit}>
        <div className="brand" style={{ padding: 0, marginBottom: 20 }}>
          <Logo size={36} />
          <div>
            <div className="brand-name" style={{ color: 'var(--text)' }}>PlinkMind</div>
            <div className="brand-sub">Sales & Marketing</div>
          </div>
        </div>
        <h2 style={{ margin: '0 0 4px' }}>Team sign in</h2>
        <p className="muted" style={{ marginTop: 0 }}>Accounts are created by the admin in Supabase.</p>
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
        <button className="btn primary full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}
