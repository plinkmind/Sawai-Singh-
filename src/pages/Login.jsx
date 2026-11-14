import { useState } from 'react';
import { supabase } from '../lib/supabase';
import Logo from '../components/Logo';

// Sign in, or create an account. A new account (no invitation) starts its own
// organisation and its creator is the admin; people invited on the Team page
// get an email link instead and join that team.
export default function Login() {
  const [mode, setMode] = useState('in'); // in | up
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [company, setCompany] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNote('');
    const mail = email.trim().toLowerCase();
    if (mode === 'in') {
      const { error } = await supabase.auth.signInWithPassword({ email: mail, password });
      if (error) setError(error.message);
    } else {
      const { data, error } = await supabase.auth.signUp({
        email: mail, password,
        options: { data: { company: company.trim() }, emailRedirectTo: window.location.origin },
      });
      if (error) setError(/signups? (are )?(not allowed|disabled)/i.test(error.message) ? 'New accounts are switched off for this app. Ask the owner for an invitation.' : error.message);
      else if (!data.session) { setNote('Check your email and click the link to confirm your address. Then sign in here.'); setMode('in'); }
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
        <h2 style={{ margin: '0 0 4px' }}>{mode === 'in' ? 'Sign in' : 'Create your account'}</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          {mode === 'in' ? 'Welcome back.' : 'You get your own workspace. Invited by a colleague? Use the link in their email instead.'}
        </p>
        {mode === 'up' && (
          <label className="field">
            <span>Company name</span>
            <input required maxLength={80} value={company} onChange={(e) => setCompany(e.target.value)} />
          </label>
        )}
        <label className="field">
          <span>Email</span>
          <input type="email" required value={email} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username"
            onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" required minLength={mode === 'up' ? 8 : undefined} value={password}
            autoComplete={mode === 'in' ? 'current-password' : 'new-password'} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <div className="error">{error}</div>}
        {note && <p className="green-text">{note}</p>}
        <button className="btn primary full" disabled={busy}>{busy ? 'One moment…' : mode === 'in' ? 'Sign in' : 'Create account'}</button>
        <p className="small muted" style={{ textAlign: 'center', marginBottom: 0 }}>
          {mode === 'in' ? 'New here? ' : 'Already have an account? '}
          <button type="button" className="link-btn" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setError(''); }}>
            {mode === 'in' ? 'Create an account' : 'Sign in'}
          </button>
        </p>
      </form>
    </div>
  );
}
