import { useEffect, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Bot, UserRound, Send, Hand, RotateCcw, Archive, Globe, ArrowLeft, Mail, ClipboardPaste, MessageCircle, HelpCircle } from 'lucide-react';
import { invokeFn } from '../components/AutopilotSettings';
import { supabase, timeAgo, fmtDateTime, stageLabel } from '../lib/supabase';

const SOCIAL = { facebook: 'Messenger', instagram: 'Instagram', whatsapp: 'WhatsApp' };

const FILTERS = [
  { key: 'ask', label: 'Bot asks you' },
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
  const [questions, setQuestions] = useState([]); // the bot's open questions to the team
  const [answer, setAnswer] = useState('');
  const [saveForAll, setSaveForAll] = useState(true); // the bot learns the answer for every client
  const bottom = useRef(null);

  const active = convs.find((c) => c.id === activeId);

  const loadConvs = async () => {
    const { data: qs } = await supabase.from('owner_questions').select('*').eq('status', 'open').order('created_at');
    setQuestions(qs ?? []);
    let q = supabase.from('conversations').select('*, leads(id, name, phone, email, organization, stage, score)')
      .order('last_message_at', { ascending: false }).limit(200);
    if (filter === 'ask') q = q.in('id', (qs ?? []).map((x) => x.conversation_id).concat('00000000-0000-0000-0000-000000000000'));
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
      .on('postgres_changes', { event: '*', schema: 'public', table: 'owner_questions' }, () => loadConvs())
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

  // the team answers the bot's question; the bot writes the reply to the client in its own words
  const openQuestion = questions.find((q) => q.conversation_id === activeId) ?? null;
  const sendAnswer = async (e) => {
    e.preventDefault();
    if (!openQuestion || !answer.trim()) return;
    setBusy('answer');
    setSendErr('');
    try {
      await invokeFn('autopilot', { action: 'owner_answer', question_id: openQuestion.id, answer: answer.trim(), save_for_all: saveForAll });
      setAnswer('');
      await loadMessages(activeId);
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
              {questions.some((q) => q.conversation_id === c.id) && <span className="tag hot-tag">Bot asks you</span>}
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
                <Link to={`/leads?lead=${active.leads.id}`} className="lead-strip">
                  <b>Lead:</b> {active.leads.name || '—'} {active.leads.phone && `· ${active.leads.phone}`} {active.leads.email && `· ${active.leads.email}`}
                  <span className="tag">{stageLabel(active.leads.stage)}</span>
                  <span className="score">{active.leads.score}</span>
                </Link>
              )}
              {messages.map((m) => (
                <div key={m.id} className={`bubble-row ${m.role === 'visitor' ? 'left' : 'right'}`}>
                  {m.role !== 'visitor' && (
                    <span className="bubble-who">{m.role === 'bot' ? <><Bot size={12} /> Bot{m.meta?.owner_answer ? ` · from ${m.meta.answered_by ?? 'your'} answer` : ''}</> : <><UserRound size={12} /> {m.meta?.by ?? 'Team'}</>}</span>
                  )}
                  {m.meta?.subject && <span className="bubble-opts">✉ {m.meta.subject}{m.meta.test ? ' · test mode' : ''}</span>}
                  <div className={`bubble ${m.role}`}>{m.content}</div>
                  {m.meta?.options?.length > 0 && <span className="bubble-opts">Buttons: {m.meta.options.join(' · ')}</span>}
                  <span className="bubble-time">{timeAgo(m.created_at)}</span>
                </div>
              ))}
              <div ref={bottom} />
            </div>

            {openQuestion && (
              <form className="card" style={{ margin: '8px 12px', padding: 14, borderColor: '#d8b4fe' }} onSubmit={sendAnswer}>
                <div className="small" style={{ marginBottom: 6 }}><HelpCircle size={14} className="inline-icon" /> <b>The bot needs your answer</b> <span className="muted">· asked {timeAgo(openQuestion.created_at)}</span></div>
                <div style={{ marginBottom: 8 }}>{openQuestion.question}</div>
                <textarea rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} style={{ width: '100%' }}
                  placeholder="Write the facts, e.g. “For 20 schools: ₹48 lakh incl. installation and teacher training, delivery in 6 weeks.” The bot turns it into a polite reply." />
                <label className="small row" style={{ gap: 6, marginTop: 6, cursor: 'pointer' }}>
                  <input type="checkbox" checked={saveForAll} onChange={(e) => setSaveForAll(e.target.checked)} />
                  Also use this answer for every client who asks the same (saved in Bot knowledge → Chatbot → FAQs). Untick for an answer only for this client.
                </label>
                <div className="row" style={{ marginTop: 8 }}>
                  <button className="btn primary" disabled={!answer.trim() || !!busy}><Send size={15} /> {busy === 'answer' ? 'Bot is replying…' : 'Send to the bot'}</button>
                  <span className="small muted">The client only ever talks to the bot. Your numbers are used exactly as written.</span>
                </div>
              </form>
            )}
            {isEmail && (
              <div className="small muted email-hint">
                The bot reads replies from Gmail and answers them itself. To write yourself, type below and click <b>Send email</b> (the bot stops for this conversation; use <b>Give back to bot</b> to resume).
                A reply that didn&apos;t come in through Gmail? Paste it and click <b>Add their reply</b>.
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
