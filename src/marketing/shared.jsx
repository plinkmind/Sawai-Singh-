import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, CheckCircle2 } from 'lucide-react';
import Logo from '../components/Logo';
import { getVisitorId, callChat } from '../lib/chatApi';
import { DEMO_MESSAGE, TOOLKIT_PDF, TOOLKIT_NAME } from './schoolsContent';
import './marketing.css';

// Loads the chat bubble on the page (same widget you put on plinkmind.world).
export function useChatWidget() {
  useEffect(() => {
    if (document.querySelector('script[data-pm-widget]')) return;
    const s = document.createElement('script');
    s.src = '/widget.js';
    s.defer = true;
    s.setAttribute('data-pm-widget', '1');
    s.setAttribute('data-label', 'Ask us anything');
    document.body.appendChild(s);
  }, []);
}

// Which A/B variant this visitor sees. Kept per browser; ?v=b previews one.
export function useVariant(key, variants, enabled = true) {
  const [variant] = useState(() => {
    const keys = Object.keys(variants);
    if (!enabled) return keys[0];
    const forced = new URLSearchParams(window.location.search).get('v');
    if (forced && keys.includes(forced)) return forced;
    try {
      const saved = localStorage.getItem(`pm_ab_${key}`);
      if (saved && keys.includes(saved)) return saved;
    } catch { /* storage blocked */ }
    const pick = keys[Math.floor(Math.random() * keys.length)];
    try { localStorage.setItem(`pm_ab_${key}`, pick); } catch { /* storage blocked */ }
    return pick;
  });
  return variant;
}

// Counts this visit for the Insights page (previews with ?v= are not counted).
export function usePageView(variant) {
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('v')) return;
    callChat({
      action: 'view',
      visitor_id: getVisitorId(),
      page_url: window.location.href,
      path: window.location.pathname,
      ...(variant ? { variant } : {}),
    }).catch(() => {});
  }, [variant]);
}

// Page title + meta description (+ optional JSON-LD) for SEO.
export function useSeo({ title, description, jsonLd }) {
  useEffect(() => {
    const prevTitle = document.title;
    document.title = title;
    let meta = document.querySelector('meta[name="description"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'description';
      document.head.appendChild(meta);
    }
    meta.content = description;
    let ld = null;
    if (jsonLd) {
      ld = document.createElement('script');
      ld.type = 'application/ld+json';
      ld.text = JSON.stringify(jsonLd);
      document.head.appendChild(ld);
    }
    return () => { document.title = prevTitle; ld?.remove(); };
  }, [title, description, jsonLd]);
}

export function bookDemo() {
  if (window.PlinkMindChat) window.PlinkMindChat.open(DEMO_MESSAGE);
  else window.location.href = `/chat?start=${encodeURIComponent(DEMO_MESSAGE)}`;
}

export function MkHeader() {
  return (
    <header className="mk-header">
      <div className="mk-wrap mk-header-in">
        <Link to="/schools" className="mk-brand"><Logo size={34} /><span>PlinkMind</span></Link>
        <nav className="mk-nav">
          <Link to="/vr-lab-for-schools">VR lab guide</Link>
          <a href="#toolkit">Free toolkit</a>
          <button className="mk-btn mk-btn-primary mk-btn-sm" onClick={bookDemo}>Book a demo</button>
        </nav>
      </div>
    </header>
  );
}

export function MkFooter() {
  return (
    <footer className="mk-footer">
      <div className="mk-wrap mk-footer-in">
        <div className="mk-brand"><Logo size={28} /><span>PlinkMind</span></div>
        <div className="mk-footer-links">
          <Link to="/schools">Schools</Link>
          <Link to="/vr-lab-for-schools">VR lab guide</Link>
          <a href="https://plinkmind.world" target="_blank" rel="noreferrer">plinkmind.world</a>
        </div>
        <p>© {new Date().getFullYear()} PlinkMind. Immersive AR, VR and XR solutions.</p>
      </div>
    </footer>
  );
}

const ROLES = ['Principal / Director', 'Academic coordinator', 'Teacher', 'Trustee / Management', 'Other'];

export function ToolkitForm({ compact }) {
  const [f, setF] = useState({ name: '', role: '', organization: '', city: '', phone: '', email: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!f.phone.trim() && !f.email.trim()) return setError('Please enter a phone number or email.');
    setBusy(true);
    try {
      await callChat({
        action: 'lead',
        visitor_id: getVisitorId(),
        page_url: window.location.href,
        form: { ...f, offer: `Downloaded the ${TOOLKIT_NAME}`, offering_category: 'education' },
      });
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="mk-form mk-form-done">
        <CheckCircle2 size={36} className="mk-ok" />
        <h3>Your toolkit is ready, {f.name.split(' ')[0]}!</h3>
        <p>12 VR lesson ideas mapped to Classes 6–10, plus a one-page readiness checklist.</p>
        <a className="mk-btn mk-btn-primary" href={TOOLKIT_PDF} target="_blank" rel="noreferrer" download><Download size={18} /> Download the PDF</a>
        <p className="mk-small">Want to see it with your own students? <button className="mk-link" onClick={bookDemo}>Book a free demo lesson →</button></p>
      </div>
    );
  }

  return (
    <form className={`mk-form ${compact ? 'compact' : ''}`} onSubmit={submit}>
      <div className="mk-grid2">
        <label><span>Your name *</span><input required value={f.name} onChange={set('name')} placeholder="e.g. Ravi Sharma" /></label>
        <label><span>Your role</span>
          <select value={f.role} onChange={set('role')}>
            <option value="">Select…</option>
            {ROLES.map((r) => <option key={r}>{r}</option>)}
          </select>
        </label>
        <label><span>School name</span><input value={f.organization} onChange={set('organization')} placeholder="e.g. ABC Public School" /></label>
        <label><span>City</span><input value={f.city} onChange={set('city')} placeholder="e.g. Jaipur" /></label>
        <label><span>Phone / WhatsApp</span><input type="tel" value={f.phone} onChange={set('phone')} placeholder="10-digit mobile" /></label>
        <label><span>Email</span><input type="email" value={f.email} onChange={set('email')} placeholder="you@school.edu.in" /></label>
      </div>
      {error && <div className="mk-error">{error}</div>}
      <button className="mk-btn mk-btn-primary mk-btn-block" disabled={busy}>
        <Download size={18} /> {busy ? 'Sending…' : 'Get the free toolkit'}
      </button>
      <p className="mk-small">Phone or email is enough. We'll only use it to send the toolkit and follow up about a demo.</p>
    </form>
  );
}
