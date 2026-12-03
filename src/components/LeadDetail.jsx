// One lead, read-only: the whole client ↔ bot conversation and the timeline of what happened.
// "Edit" opens the usual lead form.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, UserRound, Mail, Phone, Pencil, MessagesSquare, FileText, Send, Reply, BrainCircuit, HelpCircle, CalendarCheck, Clock, XCircle, Star, MailOpen, MessageCircle, ScrollText } from 'lucide-react';
import Modal from './Modal';
import { supabase, stageLabel, fmtDateTime, timeAgo } from '../lib/supabase';

const EVENT_ICON = {
  emailed: Send, followup: Send, replied: Reply, understood: BrainCircuit, asked_owner: HelpCircle, owner_answered: UserRound,
  booked: CalendarCheck, later: Clock, lost: XCircle, lead: Star, team: UserRound, opened: MailOpen,
  whatsapp: MessageCircle, reply: Reply, call_script: ScrollText,
};

export default function LeadDetail({ lead, onClose, onEdit }) {
  const [tab, setTab] = useState('conversation');
  const [convs, setConvs] = useState([]);
  const [messages, setMessages] = useState([]);
  const [events, setEvents] = useState([]);
  const [openQ, setOpenQ] = useState([]);

  useEffect(() => {
    let live = true;
    (async () => {
      const { data: cs } = await supabase.from('conversations').select('id, channel, status, contact_email, email_subject, opportunity_id, created_at')
        .eq('lead_id', lead.id).order('created_at');
      const ids = (cs ?? []).map((c) => c.id);
      const oppIds = (cs ?? []).map((c) => c.opportunity_id).filter(Boolean);
      const none = ['00000000-0000-0000-0000-000000000000'];
      const [m, ev, q, opens, calls] = await Promise.all([
        supabase.from('messages').select('*').in('conversation_id', ids.length ? ids : none).order('created_at'),
        supabase.from('lead_events').select('*').or(`lead_id.eq.${lead.id}${ids.length ? `,conversation_id.in.(${ids.join(',')})` : ''}`).order('created_at'),
        supabase.from('owner_questions').select('*').in('conversation_id', ids.length ? ids : none).eq('status', 'open'),
        supabase.from('email_log').select('id, subject, opened_at, clicked_at').in('opportunity_id', oppIds.length ? oppIds : none).not('opened_at', 'is', null),
        supabase.from('calls').select('id, scheduled_at, requested_time, status, created_at').eq('lead_id', lead.id),
      ]);
      if (!live) return;
      setConvs(cs ?? []);
      setMessages(m.data ?? []);
      setOpenQ(q.data ?? []);
      // the timeline: bot events, plus email opens and calls (which were tracked before the timeline existed)
      const seen = new Set();
      const all = [
        ...(ev.data ?? []),
        ...(opens.data ?? []).map((o) => ({ id: `open-${o.id}`, kind: 'opened', text: `Opened “${o.subject ?? 'email'}”${o.clicked_at ? ' and clicked the link' : ''}`, created_at: o.opened_at })),
        ...(calls.data ?? []).filter((c) => c.status === 'requested').map((c) => ({ id: `call-${c.id}`, kind: 'booked', text: `Asked for a call: ${c.requested_time ?? ''}`, created_at: c.created_at })),
        { id: 'created', kind: 'lead', text: `Lead created (source: ${lead.source ?? '—'})`, created_at: lead.created_at },
      ].filter((e) => (seen.has(e.id) ? false : seen.add(e.id)))
        .filter((e, i, arr) => !(e.id === 'created' && arr.some((x) => x.kind === 'lead' && x.id !== 'created')));
      all.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
      setEvents(all);
    })();
    return () => { live = false; };
  }, [lead.id, lead.created_at, lead.source]);

  const conv = convs.at(-1);
  return (
    <Modal wide title={lead.name || lead.organization || lead.email || 'Lead'} onClose={onClose}
      footer={<>
        <Link className="btn ghost" to={`/proposal/${lead.id}`} style={{ marginRight: 'auto' }}><FileText size={15} /> Proposal</Link>
        {conv && <Link className="btn ghost" to={`/conversations?c=${conv.id}`}><MessagesSquare size={15} /> Open in Conversations</Link>}
        <button className="btn primary" type="button" onClick={onEdit}><Pencil size={15} /> Edit lead</button>
      </>}>
      <div className="row small" style={{ marginBottom: 12 }}>
        <span className="tag">{stageLabel(lead.stage)}</span>
        {lead.organization && <span>{lead.organization}</span>}
        {lead.email && <a className="link" href={`mailto:${lead.email}`}><Mail size={13} className="inline-icon" /> {lead.email}</a>}
        {lead.phone && <a className="link" href={`tel:${lead.phone}`}><Phone size={13} className="inline-icon" /> {lead.phone}</a>}
        {lead.next_step && <span className="muted">Next: {lead.next_step}{lead.next_step_at ? ` · ${fmtDateTime(lead.next_step_at)}` : ''}</span>}
      </div>
      {lead.requirement && <p className="small muted" style={{ marginTop: -4 }}>About: {lead.requirement}</p>}

      {openQ.length > 0 && (
        <div className="error" style={{ background: '#faf5ff', color: '#6b21a8' }}>
          <HelpCircle size={14} className="inline-icon" /> The bot is waiting for your answer: “{openQ[0].question}” —{' '}
          <Link className="link" to={`/conversations?c=${openQ[0].conversation_id}`}>answer it</Link>
        </div>
      )}

      <div className="seg" style={{ marginBottom: 12 }}>
        <button type="button" className={tab === 'conversation' ? 'on' : ''} onClick={() => setTab('conversation')}>Conversation ({messages.length})</button>
        <button type="button" className={tab === 'timeline' ? 'on' : ''} onClick={() => setTab('timeline')}>Timeline ({events.length})</button>
      </div>

      {tab === 'conversation' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: '55vh', overflowY: 'auto', padding: 4 }}>
          {!messages.length && <div className="empty small">No conversation with this lead yet. Leads the bot creates always have one; leads added by hand or from the website form may not.</div>}
          {messages.map((m) => (
            <div key={m.id} className={`bubble-row ${m.role === 'visitor' ? 'left' : 'right'}`} style={{ maxWidth: '85%' }}>
              <span className="bubble-who">
                {m.role === 'visitor' ? <><UserRound size={12} /> Client</> : m.role === 'bot' ? <><Bot size={12} /> Bot{m.meta?.owner_answer ? ' · from your answer' : ''}</> : <><UserRound size={12} /> {m.meta?.by ?? 'Team'}</>}
              </span>
              {m.meta?.subject && <span className="bubble-opts">✉ {m.meta.subject}</span>}
              <div className={`bubble ${m.role}`}>{m.content}</div>
              <span className="bubble-time" title={fmtDateTime(m.created_at)}>{timeAgo(m.created_at)}</span>
            </div>
          ))}
        </div>
      )}

      {tab === 'timeline' && (
        <ul className="rows" style={{ maxHeight: '55vh', overflowY: 'auto' }}>
          {events.map((e) => {
            const Icon = EVENT_ICON[e.kind] ?? Clock;
            return (
              <li key={e.id} style={{ alignItems: 'flex-start' }}>
                <Icon size={15} style={{ marginTop: 2, flexShrink: 0 }} className="muted" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  {e.kind === 'call_script' && <b>Call script (for you, not sent)</b>}
                  <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{e.text}</div>
                  <div className="small muted">{fmtDateTime(e.created_at)}</div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}
