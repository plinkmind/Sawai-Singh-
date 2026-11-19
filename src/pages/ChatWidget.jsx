import { useEffect, useRef, useState } from 'react';
import { Send, X } from 'lucide-react';
import { getVisitorId, callChat as call } from '../lib/chatApi';
import Logo from '../components/Logo';

// Public chat page. Opened inside an iframe by public/widget.js on the client's website,
// or directly at /chat for testing.
// ?start=<text> sends that message right after the chat opens (used by "Book a demo" buttons).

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
      .then((d) => {
        merge(d.messages);
        const start = params.get('start');
        if (start) sendRef.current(null, start.slice(0, 300));
        if (embedded) window.parent?.postMessage({ type: 'plinkmind-chat-ready' }, '*');
      })
      .catch((e) => setError(e.message));

    // the page around the widget can send a message, e.g. a "Book a demo" button
    const onMsg = (e) => {
      if (e.source === window.parent && e.data?.type === 'plinkmind-chat-send' && typeof e.data.text === 'string') {
        sendRef.current(null, e.data.text.slice(0, 300));
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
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

  const sendRef = useRef(null);
  sendRef.current = send;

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
