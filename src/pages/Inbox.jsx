import { useEffect, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Bot, UserRound, Send, Hand, RotateCcw, Archive, Globe, ArrowLeft, Mail, ClipboardPaste, MessageCircle } from 'lucide-react';
import { invokeFn } from '../components/AutopilotSettings';
import { supabase, timeAgo, fmtDateTime, stageLabel } from '../lib/supabase';

const SOCIAL = { facebook: 'Messenger', instagram: 'Instagram', whatsapp: 'WhatsApp' };

const FILTERS = [
  { key: 'open', label: 'Open' },
  { key: 'human', label: 'Needs human' },
  { key: 'closed', label: 'Closed' },
];

export default function Inbox() {
  const [params, setParams] = useSearchParams();
  const activeId = params.get('c');
  const [filter, setFilter] = useState('open');
  const [convs, setConvs] = useState([]);
  const [messages, setMessages] = useState([]);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState('');
  const [sendErr, setSendErr] = useState('');
  const bottom = useRef(null);

  const active = convs.find((c) => c.id === activeId);

  const loadConvs = async () => {
    let q = supabase.from('conversations').select('*, leads(id, name, phone, email, organization, stage, score)')
      .order('last_message_at', { ascending: false }).limit(200);
    if (filter === 'open') q = q.neq('status', 'closed');
    if (filter === 'human') q = q.eq('status', 'human');
    if (filter === 'closed') q = q.eq('status', 'closed');
    const { data } = await q;
    setConvs(data ?? []);
  };

  const loadMessages = async (id) => {
    if (!id) return setMessages([]);
    const { data } = await supabase.from('messages').select('*').eq('conversation_id', id).order('created_at');
    setMessages(data ?? []);
  };

  useEffect(() => { loadConvs(); }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadMessages(activeId);
    if (activeId) supabase.from('conversations').update({ unread: false }).eq('id', activeId).then(() => {});
  }, [activeId]);

  // live updates
  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  useEffect(() => {
    const ch = supabase.channel('inbox')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (p) => {
        if (p.new.conversation_id === activeRef.current) {
          setMessages((m) => (m.some((x) => x.id === p.new.id) ? m : [...m, p.new]));
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, () => loadConvs())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages.length, activeId]);

  const setStatus = async (status) => {
    await supabase.from('conversations').update({ status }).eq('id', activeId);
    loadConvs();
  };

  // email conversations (Autopilot): the team's reply goes out by email; or paste the client's reply for the bot
  const emailAction = async (action) => {
    const text = reply.trim();
    if (!text || !active) return;
    setBusy(action);
    setSendErr('');
    try {
      await invokeFn('autopilot', { action, conversation_id: active.id, text });
      setReply('');
      await loadMessages(active.id);
      loadConvs();
    } catch (err) {
      setSendErr(err.message);
    } finally {
      setBusy('');
    }
  };

  // Messenger / Instagram / WhatsApp: the reply goes out on their app
  const socialSend = async () => {
    const text = reply.trim();
    if (!text || !active) return;
    setBusy('social');
    setSendErr('');
    try {
      await invokeFn('chat', { action: 'team_send', conversation_id: active.id, text });
      setReply('');
      await loadMessages(active.id);
      loadConvs();
    } catch (err) {
      setSendErr(err.message);
    } finally {
      setBusy('');
    }
  };

  const send = async (e) => {
    e.preventDefault();
    if (active?.channel === 'email') return emailAction('team_send');
    if (SOCIAL[active?.channel]) return socialSend();
    const text = reply.trim();
    if (!text || !active) return;
    setReply('');
    const { data } = await supabase.from('messages').insert({ conversation_id: active.id, role: 'agent', content: text }).select().single();
    if (data) setMessages((m) => (m.some((x) => x.id === data.id) ? m : [...m, data]));
    await supabase.from('conversations').update({ status: 'human', unread: false, last_message_at: new Date().toISOString() }).eq('id', active.id);
    loadConvs();
  };

  const title = (c) => c.leads?.name || c.display_name || (c.channel === 'email' ? c.contact_email : SOCIAL[c.channel] ? `${SOCIAL[c.channel]} ${String(c.external_id ?? '').slice(-4)}` : `Visitor ${c.visitor_id.slice(-5)}`);
  const isEmail = active?.channel === 'email';
  const lastPage = (url) => { try { return new URL(url).pathname; } catch { return url; } };

  return (
    <div className={`inbox ${activeId ? 'has-active' : ''}`}>
      <div className="inbox-list">
        <div className="inbox-list-head">
          <h1>Inbox</h1>
          <div className="seg">
            {FILTERS.map((f) => (
              <button key={f.key} className={filter === f.key ? 'on' : ''} onClick={() => setFilter(f.key)}>{f.label}</button>
            ))}
          </div>
        </div>
        {convs.length === 0 && <div className="empty small">No conversations yet. Add the widget to your website to start receiving chats.</div>}
        {convs.map((c) => (
          <button key={c.id} className={`conv ${c.id === activeId ? 'active' : ''}`} onClick={() => setParams({ c: c.id })}>
            <div className="conv-row">
              {c.unread && <span className="unread-dot" />}
              {c.channel === 'email' && <Mail size={13} className="muted" />}
              {SOCIAL[c.channel] && <span className={`ch-dot ${c.channel}`} title={SOCIAL[c.channel]}><MessageCircle size={12} /></span>}
              <b className="ellipsis">{title(c)}</b>
              <span className="muted small" style={{ marginLeft: 'auto' }}>{timeAgo(c.last_message_at)}</span>
            </div>
            <div className="conv-row small">
              <span className={`status ${c.status}`}>{c.status === 'bot' ? 'Bot handling' : c.status === 'human' ? 'Human' : 'Closed'}</span>
              {c.leads?.stage && <span className="muted">{stageLabel(c.leads.stage)}</span>}
            </div>
          </button>
        ))}
      </div>

      <div className="inbox-thread">
        {!active ? (
          <div className="empty center">Select a conversation</div>
        ) : (
          <>
            <div className="thread-head">
              <button className="icon-btn only-mobile" onClick={() => setParams({})}><ArrowLeft size={18} /></button>
              <div>
                <b>{title(active)}</b>
                <div className="small muted">
                  {SOCIAL[active.channel]
                    ? <><MessageCircle size={12} className="inline-icon" /> {SOCIAL[active.channel]}{active.channel === 'whatsapp' && active.external_id ? ` · +${active.external_id}` : ''}</>
                    : isEmail
                    ? <><Mail size={12} className="inline-icon" /> Email (Autopilot) · {active.contact_email}{active.page_url && <> · <a className="link" href={active.page_url} target="_blank" rel="noreferrer">opportunity</a></>}</>
                    : <><Globe size={12} className="inline-icon" /> {active.channel}{active.page_url ? ` · ${lastPage(active.page_url)}` : ''}</>}
                  {' '}· started {fmtDateTime(active.created_at)}
                </div>
              </div>
              <div className="row" style={{ marginLeft: 'auto' }}>
                {active.status === 'bot' && <button className="btn sm" onClick={() => setStatus('human')}><Hand size={14} /> Take over</button>}
                {active.status === 'human' && <button className="btn sm ghost" onClick={() => setStatus('bot')}><RotateCcw size={14} /> Give back to bot</button>}
                {active.status !== 'closed'
                  ? <button className="btn sm ghost" onClick={() => setStatus('closed')}><Archive size={14} /> Close</button>
                  : <button className="btn sm ghost" onClick={() => setStatus('bot')}><RotateCcw size={14} /> Reopen</button>}
              </div>
            </div>

            <div className="thread-body">
              {active.leads && (
                <Link to="/leads" className="lead-strip">
                  <b>Lead:</b> {active.leads.name || '—'} {active.leads.phone && `· ${active.leads.phone}`} {active.leads.email && `· ${active.leads.email}`}
                  <span className="tag">{stageLabel(active.leads.stage)}</span>
                  <span className="score">{active.leads.score}</span>
                </Link>
              )}
              {messages.map((m) => (
                <div key={m.id} className={`bubble-row ${m.role === 'visitor' ? 'left' : 'right'}`}>
                  {m.role !== 'visitor' && (
                    <span className="bubble-who">{m.role === 'bot' ? <><Bot size={12} /> Bot</> : <><UserRound size={12} /> Team</>}</span>
                  )}
                  {m.meta?.subject && <span className="bubble-opts">✉ {m.meta.subject}{m.meta.test ? ' · test mode' : ''}</span>}
                  <div className={`bubble ${m.role}`}>{m.content}</div>
                  {m.meta?.options?.length > 0 && <span className="bubble-opts">Buttons: {m.meta.options.join(' · ')}</span>}
                  <span className="bubble-time">{timeAgo(m.created_at)}</span>
                </div>
              ))}
              <div ref={bottom} />
            </div>

            {isEmail && (
              <div className="small muted email-hint">
                Write your email and click <b>Send email</b> (the bot stops for this conversation), or paste the client's emailed reply and click <b>Add their reply</b> so the bot answers it.
              </div>
            )}
            {sendErr && <div className="error" style={{ margin: '0 12px' }}>{sendErr}</div>}
            <form className="composer" onSubmit={send}>
              <textarea rows={isEmail ? 4 : 2} value={reply} placeholder={isEmail ? 'Your email, or the client\'s reply…' : SOCIAL[active.channel] ? `Reply on ${SOCIAL[active.channel]} — this pauses the bot for this chat` : active.status === 'bot' ? 'Type to reply — this pauses the bot for this chat' : 'Reply as PlinkMind team…'}
                onChange={(e) => setReply(e.target.value)}
                onKeyDown={(e) => { if (!isEmail && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(e); } }} />
              {isEmail ? (
                <div className="composer-btns">
                  <button className="btn primary" disabled={!reply.trim() || !!busy}><Send size={15} /> {busy === 'team_send' ? 'Sending…' : 'Send email'}</button>
                  <button type="button" className="btn" disabled={!reply.trim() || !!busy} onClick={() => emailAction('add_reply')}>
                    <ClipboardPaste size={15} /> {busy === 'add_reply' ? 'Bot is answering…' : 'Add their reply'}
                  </button>
                </div>
              ) : <button className="btn primary" disabled={!reply.trim()}><Send size={16} /></button>}
            </form>
          </>
        )}
      </div>
    </div>
  );
}
