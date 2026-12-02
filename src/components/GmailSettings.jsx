// Connect Gmail: the bot sends from the owner's Gmail and reads the client's replies in the same thread.
// Steps for Google Cloud are in docs/GMAIL.md; the short version is shown in the card.
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Mail, CheckCircle2, AlertTriangle, RefreshCw, Send, Unplug } from 'lucide-react';
import { invokeFn } from './AutopilotSettings';

export default function GmailSettings() {
  const location = useLocation();
  const [st, setSt] = useState(null);
  const [form, setForm] = useState({ client_id: '', client_secret: '' });
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = () => invokeFn('autopilot', { action: 'gmail_status' }).then(setSt).catch((e) => setErr(e.message));
  useEffect(() => {
    load();
    const q = new URLSearchParams(location.search);
    if (q.get('gmail') === 'connected') setMsg(`Gmail connected: ${q.get('address') ?? ''}. The bot now sends from it and reads replies every 3 minutes.`);
    if (q.get('gmail_error')) setErr(q.get('gmail_error'));
  }, [location.search]);

  const act = async (name, fn) => {
    setBusy(name); setErr(''); setMsg('');
    try { await fn(); } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };
  const saveClient = (e) => {
    e.preventDefault();
    act('save', async () => {
      await invokeFn('autopilot', { action: 'gmail_save_client', ...form });
      setForm({ client_id: '', client_secret: '' });
      setMsg('Saved. Now press Connect Gmail.');
      await load();
    });
  };
  const connect = () => act('connect', async () => {
    const r = await invokeFn('autopilot', { action: 'gmail_auth_url' });
    window.location.href = r.url;
  });
  const test = () => act('test', async () => {
    const r = await invokeFn('autopilot', { action: 'gmail_test' });
    setMsg(`Test email sent to ${r.to}. Open it to see how clients will see your emails.`);
  });
  const checkNow = () => act('check', async () => {
    const r = await invokeFn('autopilot', { action: 'check_replies' });
    setMsg(r.skipped ?? r.error ?? `Checked Gmail: ${r.replies ?? 0} new ${r.replies === 1 ? 'reply' : 'replies'} answered.`);
    await load();
  });
  const disconnect = () => {
    if (!window.confirm('Stop sending from Gmail? The bot goes back to Brevo and stops reading Gmail replies.')) return;
    act('disconnect', async () => { await invokeFn('autopilot', { action: 'gmail_disconnect' }); await load(); });
  };

  const copy = (t) => navigator.clipboard?.writeText(t).then(() => setMsg('Copied.'), () => {});
  const connected = st?.connected && st?.email_via === 'gmail';

  return (
    <div className="card">
      <h2 className="card-title"><Mail size={16} className="inline-icon" /> Send and reply from Gmail</h2>
      <p className="small muted" style={{ marginTop: -6 }}>
        The bot sends every email to clients from your Gmail and reads their replies in the same thread, every 3 minutes.
        It answers them itself, and asks you here when it doesn&apos;t know something.
      </p>

      {err && <div className="error"><AlertTriangle size={14} className="inline-icon" /> {err}</div>}
      {msg && <p className="small" style={{ color: '#15803d' }}><CheckCircle2 size={14} className="inline-icon" /> {msg}</p>}

      {st && connected && !st.error && (
        <p><CheckCircle2 size={15} className="inline-icon" style={{ color: 'var(--green, #16a34a)' }} /> Connected: <strong>{st.address}</strong>
          {st.checked_at && <span className="muted small"> · replies last checked {new Date(st.checked_at).toLocaleString('en-IN')}</span>}</p>
      )}
      {st?.error && <div className="error"><AlertTriangle size={14} className="inline-icon" /> Gmail stopped working: {st.error} Press Connect Gmail again.</div>}

      {st && !st.has_client && (
        <ol className="small" style={{ paddingLeft: 18, lineHeight: 1.6 }}>
          <li>In <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">Google Cloud Console</a> create a project and enable the <strong>Gmail API</strong>.</li>
          <li>OAuth consent screen: type <strong>External</strong>, add your Gmail as a test user, then press <strong>Publish app</strong> (so access doesn&apos;t expire after 7 days).</li>
          <li>Credentials → Create credentials → OAuth client ID → <strong>Web application</strong>. Under Authorised redirect URIs add:
            <div className="row" style={{ gap: 6, marginTop: 4 }}>
              <code style={{ wordBreak: 'break-all' }}>{st.redirect_uri}</code>
              <button type="button" className="btn sm" onClick={() => copy(st.redirect_uri)}>Copy</button>
            </div>
          </li>
          <li>Paste the Client ID and Client secret below.</li>
        </ol>
      )}

      {st && (!st.has_client || !connected) && (
        <form onSubmit={saveClient} className="row" style={{ gap: 10, alignItems: 'flex-end' }}>
          <label className="field" style={{ flex: 1, minWidth: 220 }}><span>Google Client ID</span>
            <input value={form.client_id} onChange={(e) => setForm({ ...form, client_id: e.target.value })} placeholder={st.client_id ?? '…apps.googleusercontent.com'} />
          </label>
          <label className="field" style={{ flex: 1, minWidth: 180 }}><span>Google Client secret</span>
            <input type="password" value={form.client_secret} onChange={(e) => setForm({ ...form, client_secret: e.target.value })} placeholder={st.has_client ? 'saved (paste to replace)' : 'GOCSPX-…'} />
          </label>
          <div className="field"><button className="btn" disabled={!!busy || !form.client_id || !form.client_secret}>{busy === 'save' ? 'Saving…' : 'Save'}</button></div>
        </form>
      )}

      <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        {st?.has_client && (
          <button type="button" className="btn primary" onClick={connect} disabled={!!busy}>
            <Mail size={15} /> {busy === 'connect' ? 'Opening Google…' : connected ? 'Reconnect Gmail' : 'Connect Gmail'}
          </button>
        )}
        {connected && <button type="button" className="btn" onClick={test} disabled={!!busy}><Send size={15} /> {busy === 'test' ? 'Sending…' : 'Send me a test email'}</button>}
        {connected && <button type="button" className="btn" onClick={checkNow} disabled={!!busy}><RefreshCw size={15} /> {busy === 'check' ? 'Checking…' : 'Check replies now'}</button>}
        {connected && <button type="button" className="btn" onClick={disconnect} disabled={!!busy}><Unplug size={15} /> Disconnect</button>}
      </div>
      {connected && (
        <p className="small muted" style={{ marginTop: 10 }}>
          Gmail allows about 500 emails a day. Keep the bot&apos;s daily limit at 20 for the first two weeks, then raise it slowly, so Google doesn&apos;t treat it as spam.
        </p>
      )}
    </div>
  );
}
