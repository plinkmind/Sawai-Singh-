import { useEffect, useRef, useState } from 'react';
import { Send, X } from 'lucide-react';
import { CHAT_URL, SUPABASE_KEY } from '../lib/supabase';
  import Logo from '../components/Logo';
// Public chat page. Opened inside an iframe by public/widget.js on plinkmind.world,
// or directly at /chat for testing.

function getVisitorId() {
  const make = () => `v-${crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now()}`;
  try {
    let id = localStorage.getItem('pm_visitor_id');
    if (!id) { id = make(); localStorage.setItem('pm_visitor_id', id); }
    return id;
  } catch {
    if (!window.__pmVisitor) window.__pmVisitor = make();
    return window.__pmVisitor;
  }
}

async function call(body) {
  const res = await fetch(CHAT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

export default function ChatWidget() {
  const params = new URLSearchParams(window.location.search);
  const embedded = params.get('embed') === '1';
  const pageUrl = params.get('page') || document.referrer || window.location.href;

  const visitorId = useRef(getVisitorId()).current;
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const [error, setError] = useState('');
  const bottom = useRef(null);
  const lastAt = useRef(null);

  const merge = (incoming) => {
    if (!incoming?.length) return;
    setMessages((prev) => {
      const ids = new Set(prev.map((m) => m.id));
      const next = [...prev, ...incoming.filter((m) => !ids.has(m.id))];
      lastAt.current = next[next.length - 1]?.created_at ?? lastAt.current;
      return next;
    });
  };

  useEffect(() => {
    document.body.classList.add('widget-body');
    call({ action: 'init', visitor_id: visitorId, page_url: pageUrl })
      .then((d) => merge(d.messages))
      .catch((e) => setError(e.message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // poll for replies from the team
  useEffect(() => {
    const t = setInterval(() => {
      if (document.hidden || !lastAt.current) return;
      call({ action: 'poll', visitor_id: visitorId, since: lastAt.current }).then((d) => merge(d.messages)).catch(() => {});
    }, 5000);
    return () => clearInterval(t);
  }, [visitorId]);

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages.length, typing]);

  const send = async (e, override) => {
    e?.preventDefault();
    const msg = (override ?? text).trim();
    if (!msg || typing) return;
    if (!override) setText('');
    setError('');
    const temp = { id: `tmp-${Date.now()}`, role: 'visitor', content: msg, created_at: new Date().toISOString() };
    setMessages((m) => [...m, temp]);
    setTyping(true);
    try {
      const d = await call({ action: 'send', visitor_id: visitorId, message: msg, page_url: pageUrl });
      setMessages((m) => m.filter((x) => x.id !== temp.id));
      merge(d.messages);
    } catch (err) {
      setError(err.message);
    } finally {
      setTyping(false);
    }
  };

  const last = messages[messages.length - 1];
  const linkify = (s) =>
    s.split(/(https?:\/\/[^\s]+)/g).map((part, i) =>
      /^https?:\/\//.test(part) ? <a key={i} href={part} target="_blank" rel="noreferrer">{part}</a> : part);

  const close = () =>window.parent?.postMessage({ type: 'plinkmind-chat-close' }, '*');

  return (
    <div className={`widget ${embedded ? 'embedded' : 'standalone'}`}>
      <div className="widget-head">
          <Logo size={32} />
        <div>
          <b>PlinkMind</b>
          <div className="widget-sub"><span className="online" /> Usually replies instantly</div>
        </div>
        {embedded && <button className="icon-btn light" onClick={close} aria-label="Close chat"><X size={18} /></button>}
      </div>

      <div className="widget-body-scroll">
        {messages.map((m) => (
          <div key={m.id} className={`wmsg ${m.role === 'visitor' ? 'me' : 'them'}`}>
            {m.role === 'agent' && <span className="wwho">PlinkMind team</span>}
            <div className="wbubble">{linkify(m.content)}</div>
          </div>
        ))}
        {!typing && last?.role === 'bot' && last.meta?.options?.length > 0 && (
          <div className="wopts">
            {last.meta.options.map((o) => (
              <button key={o} type="button" onClick={() => send(null, o)}>{o}</button>
            ))}
          </div>
        )}
        {typing && <div className="wmsg them"><div className="wbubble typing"><i /><i /><i /></div></div>}
        {error && <div className="werror">{error}</div>}
        <div ref={bottom} />
      </div>

      <form className="widget-input" onSubmit={send}>
        <input value={text} maxLength={2000} placeholder="Type your message…" onChange={(e) => setText(e.target.value)} />
        <button disabled={!text.trim() || typing} aria-label="Send"><Send size={16} /></button>
      </form>
      <div className="widget-foot">PlinkMind assistant · our team can join anytime</div>
    </div>
  );
}
