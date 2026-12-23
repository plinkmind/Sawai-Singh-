import { useEffect, useRef, useState } from 'react';
import {
  Radar, RefreshCw, Mail, ExternalLink, Copy, Check, X, Plus, Pencil, Trash2, FlaskConical, CheckCircle2, Ban,
  Phone, AtSign, Info, Sparkles, Pause, Play, ChevronDown, Plug, Globe, KeyRound, Bot, MessageSquare, Trash, Target,
  CalendarClock, FileText, Eye, BrainCircuit, Bookmark, Building2, Download, Search, Megaphone,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase, timeAgo } from '../lib/supabase';
import Modal from '../components/Modal';
import { draftFor } from '../finder/drafts';
import { EmailStatus } from './FindClients';
import { LIST_TABS, tabQuery } from '../finder/opportunityData';
import { gmailComposeUrl } from '../lib/gmail';
import OpportunityExport from '../components/OpportunityExport';

const BOT_BADGE = {
  emailed: { cls: 'bot', text: 'Bot emailed — waiting for reply' },
  sending: { cls: 'bot', text: 'Bot is sending…' },
  talking: { cls: 'bot', text: 'Bot is talking with them' },
  human: { cls: 'warn', text: 'Needs you — open the conversation' },
  waiting_owner: { cls: 'warn', text: 'The bot asked you a question — answer it in Conversations' },
  call: { cls: 'warn', text: 'Phone only — in Leads with the next step "Call"' },
  bid: { cls: 'warn', text: 'Tender — in Leads with the bid deadline' },
  later: { cls: 'bot', text: 'Said "not now" — the bot will check back' },
  lead: { cls: 'lead', text: 'Interested — in Leads' },
  no_email: { cls: 'muted', text: 'No email yet — the contact is being looked up; you can also contact them on the source site' },
  unverified: { cls: 'warn', text: 'Email not verified — check it, then use Write email' },
  bad_contact: { cls: 'warn', text: 'The email is a portal, no-reply or department inbox — find the buyer\'s contact, then use Write email' },
  not_buyer: { cls: 'muted', text: 'Not emailed: the AI judged they are not a likely buyer (reason below) — restore it if that is wrong' },
};

function readName() { try { return localStorage.getItem('pm_outreach_name') ?? ''; } catch { return ''; } }

function CopyBtn({ text, label }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className="btn sm" onClick={async () => {
      try { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 1500); } catch { /* blocked */ }
    }}>{ok ? <Check size={14} /> : <Copy size={14} />} {ok ? 'Copied' : label}</button>
  );
}

const scoreCls = (s) => (s >= 70 ? 'hot' : s >= 50 ? 'warm' : '');

// "closes in 3 days" (red when 3 days or less)
function Deadline({ iso }) {
  if (!iso) return null;
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);
  const date = new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  if (days < 0) return <span className="tag muted-tag"><CalendarClock size={12} className="inline-icon" /> Closed {date}</span>;
  return (
    <span className={`tag ${days <= 3 ? 'danger-tag' : 'warn-tag'}`} title="Last date to apply">
      <CalendarClock size={12} className="inline-icon" /> {days === 0 ? 'Closes today' : `Closes in ${days} day${days === 1 ? '' : 's'}`} · {date}
    </span>
  );
}

// invoke an edge function and turn errors into readable text
async function invoke(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch { /* keep message */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

// ───────────── One opportunity card ─────────────
const INTENT = { tender: 'Tender', rfp: 'RFP / quotation', request: 'Asking for a vendor' };

function OppCard({ o, offering, onWrite, onContacted, onDismiss, onRestore, onBlock, onNotWaste, onFindContact, finding, settings, selected, onSelect }) {
  const draft = draftFor(o, offering, settings, readName());
  const badge = o.status !== 'waste' ? BOT_BADGE[o.bot_stage] : null;
  return (
    <div className={`card opp ${selected ? 'selected' : ''}`}>
      <div className="opp-top">
        <input type="checkbox" className="opp-check" checked={selected} onChange={() => onSelect(o.id)} aria-label="Select" />
        <span className={`score ${scoreCls(o.match_score)}`} title="How well this matches your offerings">{o.match_score}% match</span>
        {offering && <span className="tag">{offering.name}</span>}
        <span className="small muted">{o.source_name} · {timeAgo(o.published_at || o.created_at)}</span>
        {o.budget && <span className="tag muted-tag">{o.budget}</span>}
        <Deadline iso={o.deadline} />
        {INTENT[o.intent] && <span className="tag green-tag" title="A buying signal: someone is asking for this"><Megaphone size={12} className="inline-icon" /> {INTENT[o.intent]}</span>}
        {o.kind === 'prospect' && <span className="tag muted-tag" title="Found by an organisation search (not a posted requirement)"><Building2 size={12} className="inline-icon" /> Organisation</span>}
        <EmailStatus status={o.email_status} />
        {o.doc_read && <span className="tag muted-tag" title="The tender document (PDF) was read for details"><FileText size={12} className="inline-icon" /> Document read</span>}
        {o.opened_at && <span className="tag on-tag" title={`Opened ${timeAgo(o.opened_at)}`}><Eye size={12} className="inline-icon" /> Email opened</span>}
      </div>
      {badge && (
        <div className={`bot-badge ${badge.cls}`}>
          {badge.cls === 'lead' ? <Target size={13} /> : <Bot size={13} />} {badge.text}
          {o.bot_stage === 'emailed' && o.followups > 0 && <span className="muted"> · {o.followups} follow-up sent</span>}
          {o.bot_last_at && <span className="muted"> · {timeAgo(o.bot_last_at)}</span>}
        </div>
      )}
      {o.bot_stage === 'bad_contact' && o.waste_reason && <div className="small muted">{o.waste_reason}</div>}
      {o.status === 'waste' && (
        <div className="bot-badge waste"><Trash size={13} /> Waste: {o.waste_reason || 'not a fit'}</div>
      )}
      <a className="opp-title" href={o.url} target="_blank" rel="noreferrer">{o.title}</a>
      {o.ai_fit && (
        <div className={`ai-line ${o.ai_fit}`}>
          <BrainCircuit size={13} /> AI: {o.ai_fit === 'yes' ? 'good fit' : o.ai_fit === 'maybe' ? 'maybe' : 'not a fit'}{o.ai_reason ? ` — ${o.ai_reason}` : ''}
        </div>
      )}
      {o.summary && <p className="clamp opp-summary">{o.summary}</p>}
      <div className="opp-meta">
        {o.matched?.length > 0 && <span className="small muted">Matched: {o.matched.slice(0, 5).join(', ')}</span>}
        {o.contact_email && <span className="small"><AtSign size={12} className="inline-icon" /> {o.contact_email}</span>}
        {o.contact_phone && <span className="small"><Phone size={12} className="inline-icon" /> {o.contact_phone}</span>}
        {o.org_name && o.kind !== 'prospect' && <span className="small"><Building2 size={12} className="inline-icon" /> {o.org_name}</span>}
        {!o.contact_email && !o.contact_phone && o.contact_status === 'pending' && <span className="small muted"><Search size={12} className="inline-icon" /> Looking for the buyer's contact…</span>}
        {!o.contact_email && !o.contact_phone && o.contact_status === 'not_found' && <span className="small muted">No public contact found — reply on the source page</span>}
        {o.status === 'contacted' && o.sent_at && <span className="small green-text"><CheckCircle2 size={12} className="inline-icon" /> Emailed {timeAgo(o.sent_at)}</span>}
      </div>
      <div className="otask-actions">
        {o.status === 'new' && (
          <>
            <button className="btn sm primary" onClick={() => onWrite(o, draft)}><Mail size={14} /> Write email</button>
            {o.contact_email && (
              <a className="btn sm" href={gmailComposeUrl({ to: o.contact_email, subject: draft.subject, body: draft.body })}
                target="_blank" rel="noreferrer" title="Open this email in Gmail, ready to send"><Mail size={14} /> Open in Gmail</a>
            )}
            <CopyBtn text={draft.reply} label="Copy reply" />
            <a className="btn sm" href={o.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open source</a>
            {!o.contact_email && !o.contact_phone && o.kind !== 'prospect' && (
              <button className="btn sm" onClick={() => onFindContact(o)} disabled={finding === o.id} title="Read the source page and the buyer's website for an official contact">
                <Search size={14} className={finding === o.id ? 'spin' : ''} /> {finding === o.id ? 'Looking…' : 'Find contact'}
              </button>
            )}
            <span className="spacer" />
            <button className="btn sm ghost" onClick={() => onContacted(o)} title="You replied on the website or by phone">Mark contacted</button>
            <button className="btn sm ghost danger" onClick={() => onDismiss(o)}><X size={14} /> Not relevant</button>
          </>
        )}
        {o.status === 'contacted' && (
          <>
            {o.conversation_id && <Link className="btn sm primary" to={`/conversations?c=${o.conversation_id}`}><MessageSquare size={14} /> Open conversation</Link>}
            <a className="btn sm" href={o.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open source</a>
            {o.lead_id && <a className="btn sm" href="/leads">Open in Leads</a>}
            <span className="spacer" />
            {o.contact_email && <button className="btn sm ghost danger" onClick={() => onBlock(o)} title="They replied no"><Ban size={14} /> They said no</button>}
          </>
        )}
        {o.status === 'dismissed' && <button className="btn sm ghost" onClick={() => onRestore(o)}>Move back to New</button>}
        {o.status === 'waste' && (
          <>
            {o.conversation_id && <Link className="btn sm" to={`/conversations?c=${o.conversation_id}`}><MessageSquare size={14} /> See conversation</Link>}
            <a className="btn sm" href={o.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open source</a>
            <span className="spacer" />
            <button className="btn sm ghost" onClick={() => onNotWaste(o)} title={o.bot_stage === 'not_buyer' ? 'The bot will email them' : "You'll handle it yourself"}>{o.bot_stage === 'not_buyer' ? 'They are a buyer — email them' : 'Not waste'}</button>
          </>
        )}
      </div>
    </div>
  );
}

// ───────────── Page ─────────────
export default function Opportunities() {
  const [tab, setTab] = useState('new');
  const [rows, setRows] = useState([]);
  const [counts, setCounts] = useState({});
  const [offerings, setOfferings] = useState([]);
  const [settings, setSettings] = useState({});
  const [offFilter, setOffFilter] = useState('');
  const [minScore, setMinScore] = useState(0);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [composer, setComposer] = useState(null);
  const [sending, setSending] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);
  // everything relevant is shown; tick the box to see only the ones you can contact right now
  const [contactOnly, setContactOnly] = useState(false);
  const [finding, setFinding] = useState('');
  const [params, setParams] = useSearchParams();
  const q = (params.get('q') ?? '').trim(); // from the search box here, or the one in the top bar
  const [term, setTerm] = useState(q);
  const [total, setTotal] = useState(0);
  const [hiddenNoContact, setHidden] = useState(0);
  const [more, setMore] = useState(false);
  const shownRef = useRef(0);
  useEffect(() => { setTerm(q); }, [q]);
  // typing in the search box updates the address (so it can be cleared, shared or bookmarked)
  useEffect(() => {
    if (term.trim() === q) return undefined;
    const t = setTimeout(() => setParams((p) => { const n = new URLSearchParams(p); if (term.trim()) n.set('q', term.trim()); else n.delete('q'); return n; }, { replace: true }), 350);
    return () => clearTimeout(t);
  }, [term]); // eslint-disable-line react-hooks/exhaustive-deps

  const flash = (t) => { setNotice(t); setTimeout(() => setNotice(''), 5000); };

  // The filters run in the database, so they cover every opportunity (not only the first page).
  const filtered = (query, t, { withContact = contactOnly } = {}) => {
    // the Contacted tab has its own "or"; it joins the others below so the request has only one
    let x = t === 'contacted' ? query.eq('status', 'contacted') : tabQuery(query, t);
    if (offFilter) x = x.eq('offering_id', offFilter);
    if (minScore > 0) x = x.gte('match_score', minScore);
    const word = q.replace(/[%,()*\\:"]/g, ' ').replace(/\s+/g, ' ').trim();
    const conds = t === 'contacted' ? ['or(bot_stage.is.null,bot_stage.eq.lead,bot_stage.eq.no_email)'] : [];
    if (word) conds.push(`or(title.ilike.%${word}%,org_name.ilike.%${word}%,source_name.ilike.%${word}%,summary.ilike.%${word}%,contact_email.ilike.%${word}%)`);
    if (withContact) conds.push('or(contact_email.ilike.%@%,contact_phone.ilike.%_%)');
    if (conds.length === 1) x = x.or(conds[0].slice(3, -1));
    if (conds.length > 1) x = x.or(`and(${conds.join(',')})`);
    return x;
  };
  const PAGE = 100;

  const load = async (append = false) => {
    if (!append) setLoading(true);
    const from = append ? rows.length : 0;
    const size = append ? PAGE : Math.max(PAGE, shownRef.current);
    const { data, error } = await filtered(supabase.from('opportunities').select('*'), tab)
      .order(tab === 'new' ? 'match_score' : tab === 'bot' ? 'bot_last_at' : 'created_at', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false })
      .range(from, from + size - 1);
    if (error) setError(error.message.includes('opportunities') ? 'Run supabase/migrations/005_finder_calls.sql in Supabase first.' : error.message);
    else setError('');
    const next = append ? [...rows, ...(data ?? [])] : data ?? [];
    setRows(next);
    shownRef.current = next.length;
    setMore((data ?? []).length === size);
    if (!append) setSelected(new Set());
    const keys = ['new', 'orgs', 'bot', 'contacted', 'waste', 'dismissed'];
    const res = await Promise.all(keys.map((k) => filtered(supabase.from('opportunities').select('id', { count: 'exact', head: true }), k)));
    const c = Object.fromEntries(keys.map((k, i) => [k, res[i].count ?? 0]));
    setCounts(c);
    setTotal(c[tab] ?? next.length);
    if (contactOnly) {
      const all = await filtered(supabase.from('opportunities').select('id', { count: 'exact', head: true }), tab, { withContact: false });
      setHidden(Math.max(0, (all.count ?? 0) - (c[tab] ?? 0)));
    } else setHidden(0);
    setLoading(false);
  };

  useEffect(() => {
    supabase.from('offerings').select('id, name, description, category').order('created_at').then(({ data }) => setOfferings(data ?? []));
    supabase.from('bot_settings').select('*').eq('id', 1).maybeSingle().then(({ data }) => {
      setSettings(data ?? {});
    });
  }, []);
  useEffect(() => { shownRef.current = 0; load(); }, [tab, offFilter, minScore, contactOnly, q]); // eslint-disable-line react-hooks/exhaustive-deps

  // the bot works in the background: refresh when it changes something
  useEffect(() => {
    let t;
    const ch = supabase.channel('opps')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'opportunities' }, () => { clearTimeout(t); t = setTimeout(load, 1500); })
      .subscribe();
    return () => { clearTimeout(t); supabase.removeChannel(ch); };
  }, [tab, offFilter, minScore, contactOnly, q]); // eslint-disable-line react-hooks/exhaustive-deps

  const notWaste = async (o) => {
    if (o.bot_stage === 'not_buyer') {
      // the AI was wrong: back to New, approved, so the bot emails them on its next run
      await supabase.from('opportunities').update({ status: 'new', bot_stage: null, waste_reason: null, ai_fit: 'yes', ai_reason: 'Approved by you' }).eq('id', o.id);
      flash('Approved. The bot will email them on its next run.');
      load();
      return;
    }
    await supabase.from('opportunities').update({ status: 'contacted', bot_stage: 'human', waste_reason: null }).eq('id', o.id);
    flash('Moved to Bot talking as "Needs you". The bot will not email them again by itself.');
    load();
  };

  const findContact = async (o) => {
    setFinding(o.id);
    setError('');
    try {
      const r = await invoke('finder', { action: 'enrich', opportunity_id: o.id });
      flash(r.found ? 'Contact found and saved.' : 'No public contact found on the source page or the buyer\'s website. Reply on the source page instead.');
      load();
    } catch (err) {
      setError(`Could not look for the contact: ${err.message}`);
    } finally {
      setFinding('');
    }
  };

  const runNow = async () => {
    setRunning(true);
    setError('');
    try {
      const r = await invoke('finder', { action: 'run' });
      const errs = (r.report ?? []).filter((x) => x.error);
      flash(`Checked ${r.report?.length ?? 0} sources: ${r.added} new ${r.added === 1 ? 'opportunity' : 'opportunities'}`
        + `${r.no_contact ? ` (${r.no_contact} without a contact yet: being looked up)` : ''}`
        + `${r.enrich?.found ? `, contact found for ${r.enrich.found} earlier ${r.enrich.found === 1 ? 'one' : 'ones'}` : ''}.`
        + `${errs.length ? ` ${errs.length} source(s) had a problem — see Automation → Sources.` : ''}`);
      if (tab !== 'new') setTab('new'); else load();
    } catch (err) {
      setError(`Could not run the finder: ${err.message}. Is the "finder" function deployed?`);
    } finally {
      setRunning(false);
    }
  };

  const setStatus = async (o, status) => {
    await supabase.from('opportunities').update({ status }).eq('id', o.id);
    load();
  };

  // replied on the platform / by phone → lead in the pipeline
  const markContacted = async (o) => {
    const off = offerings.find((x) => x.id === o.offering_id);
    let leadId = o.lead_id;
    if (!leadId) {
      const { data } = await supabase.from('leads').insert({
        email: o.contact_email, phone: o.contact_phone, offering_id: o.offering_id, interest: off?.name ?? null,
        requirement: o.title, stage: 'new', source: 'finder', score: Math.min(60, Math.round(o.match_score / 2) + 10),
        notes: `Opportunity: ${o.title}\n${o.url}\nContacted outside email`,
      }).select('id').single();
      leadId = data?.id ?? null;
    }
    await supabase.from('opportunities').update({ status: 'contacted', lead_id: leadId }).eq('id', o.id);
    flash('Marked as contacted and added to Leads.');
    load();
  };

  const block = async (o) => {
    if (!confirm(`${o.contact_email} will never be emailed again by this app. Continue?`)) return;
    await supabase.from('do_not_contact').upsert({ email: o.contact_email, reason: `Replied no to: ${o.title}`.slice(0, 300) });
    await supabase.from('opportunities').update({ status: 'dismissed' }).eq('id', o.id);
    flash(`${o.contact_email} added to do-not-contact.`);
    load();
  };

  const openComposer = (o, draft) => setComposer({ opp: o, to: o.contact_email ?? '', subject: draft.subject, body: draft.body, error: '' });

  const send = async (e) => {
    e.preventDefault();
    setSending(true);
    try {
      // sent from the connected Gmail (or Brevo); the bot answers their replies and follows up
      await invoke('autopilot', { action: 'manual_send', opportunity_id: composer.opp.id, to: composer.to, subject: composer.subject, body: composer.body });
      setComposer(null);
      flash(`Email sent to ${composer.to}. The bot will answer their reply, and they become a lead when they write back.`);
      load();
    } catch (err) {
      setComposer((c) => ({ ...c, error: err.message }));
    } finally {
      setSending(false);
    }
  };

  const toggle = (id) => setSelected((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // delete = hidden for good; the finder remembers it and never adds it back
  const bulk = async (status) => {
    const ids = [...selected];
    if (!ids.length) return;
    if (status === 'deleted' && !confirm(`Delete ${ids.length} ${ids.length === 1 ? 'opportunity' : 'opportunities'}? They will not come back in future searches.`)) return;
    setDeleting(true);
    setError('');
    for (let i = 0; i < ids.length; i += 100) {
      const { error: e } = await supabase.from('opportunities').update({ status }).in('id', ids.slice(i, i + 100));
      if (e) {
        setError(e.message.includes('check') ? 'Run supabase/migrations/012_delete_opportunities.sql in Supabase first.' : e.message);
        setDeleting(false);
        return;
      }
    }
    setDeleting(false);
    flash(status === 'deleted' ? `Deleted ${ids.length}.` : `Moved ${ids.length} to Not relevant.`);
    load();
  };

  const shown = rows;
  const filtersOn = !!(offFilter || minScore > 0 || contactOnly || q);
  const clearFilters = () => { setOffFilter(''); setMinScore(0); setContactOnly(false); setTerm(''); };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1><Radar size={22} className="inline-icon" /> Opportunities</h1>
          <p className="muted">People and organisations asking for what you sell: tenders, requests for quotation and public posts, found automatically. Matches are kept even before a contact is known; the contact is looked up afterwards.</p>
        </div>
        <div className="row">
          <button className="btn ghost" onClick={() => setExporting(true)} title="Download opportunities with email, phone and Gmail links">
            <Download size={16} /> Download CSV
          </button>
          <button className="btn primary" onClick={runNow} disabled={running}>
            <RefreshCw size={16} className={running ? 'spin' : ''} /> {running ? 'Searching…' : 'Find now'}
          </button>
        </div>
      </div>

      <div className={`ap-bar ${settings.autopilot_on ? 'on' : ''}`}>
        <Bot size={18} />
        {settings.autopilot_on ? (
          <span>
            <b>Autopilot is ON.</b> The bot emails new matches of {settings.autopilot_min_score ?? 50}%+ that have an email, answers replies and books calls.
            {settings.autopilot_test_email && <> <span className="tag warn-tag">Test mode → {settings.autopilot_test_email}</span></>}
          </span>
        ) : (
          <span><b>Autopilot is OFF.</b> Turn it on and the bot contacts strong matches, talks with them and books calls by itself.</span>
        )}
        <Link className="btn sm" to="/settings/knowledge#autopilot">{settings.autopilot_on ? 'Settings' : 'Set up Autopilot'}</Link>
      </div>

      <div className="otabs">
        {LIST_TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>
            {t.label}{counts[t.key] !== undefined ? ` (${counts[t.key]})` : ''}
          </button>
        ))}
      </div>

      {notice && <div className="onotice">{notice}</div>}
      {error && <div className="error">{error}</div>}

      <div className="toolbar">
        <label className="opp-search">
          <Search size={15} />
          <input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search title, organisation, source…" aria-label="Search opportunities" />
          {term && <button type="button" className="icon-btn" onClick={() => setTerm('')} aria-label="Clear search"><X size={14} /></button>}
        </label>
        <select value={offFilter} onChange={(e) => setOffFilter(e.target.value)}>
          <option value="">All offerings</option>
          {offerings.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <select value={minScore} onChange={(e) => setMinScore(Number(e.target.value))}>
          <option value={0}>Any match %</option>
          <option value={30}>30%+ match</option>
          <option value={50}>50%+ match</option>
          <option value={70}>70%+ match</option>
          <option value={85}>85%+ match</option>
        </select>
        <label className="check contact-only" title="Hide opportunities that have no email and no phone number">
          <input type="checkbox" checked={contactOnly} onChange={(e) => setContactOnly(e.target.checked)} />
          <span><AtSign size={13} className="inline-icon" /> Only with email or phone{hiddenNoContact ? ` (${hiddenNoContact} hidden)` : ''}</span>
        </label>
        {shown.length > 0 && (
          <label className="check select-all">
            <input type="checkbox" checked={shown.length > 0 && shown.every((o) => selected.has(o.id))}
              onChange={(e) => setSelected(e.target.checked ? new Set(shown.map((o) => o.id)) : new Set())} />
            <span>Select all ({shown.length})</span>
          </label>
        )}
      </div>
      {selected.size > 0 && (
        <div className="bulk-bar">
          <b>{selected.size} selected</b>
          <button className="btn sm" onClick={() => setExporting(true)}><Download size={14} /> Download CSV</button>
          <button className="btn sm danger" onClick={() => bulk('deleted')} disabled={deleting}><Trash2 size={14} /> {deleting ? 'Deleting…' : 'Delete'}</button>
          {(tab === 'new' || tab === 'orgs') && <button className="btn sm" onClick={() => bulk('dismissed')} disabled={deleting}><X size={14} /> Not relevant</button>}
          {tab === 'dismissed' && <button className="btn sm" onClick={() => bulk('new')} disabled={deleting}>Move back to New</button>}
          <button className="btn sm ghost" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}
      {!loading && filtersOn && (
        <p className="small muted filter-line">
          {total} {total === 1 ? 'opportunity matches' : 'opportunities match'} in this tab
          {Object.entries(counts).some(([k, n]) => k !== tab && n > 0) && <> · also {Object.entries(counts).filter(([k, n]) => k !== tab && n > 0).map(([k, n]) => `${n} in ${LIST_TABS.find((t) => t.key === k)?.label}`).join(', ')}</>}
          {' · '}<button type="button" className="link" onClick={clearFilters}>Clear filters</button>
        </p>
      )}
      {loading ? <p className="muted">Loading…</p> : shown.length === 0 ? (
        <div className="empty">
          {filtersOn ? <>Nothing matches these filters in this tab. <button type="button" className="link" onClick={clearFilters}>Clear filters</button></> : tab === 'new'
            ? <>No new opportunities{contactOnly && hiddenNoContact ? ' with contact details' : ''} yet. Add what you sell in <Link className="link" to="/settings">Settings → Business profile</Link>, then click <b>Find now</b>.</>
            : tab === 'bot' ? 'The bot is not talking with anyone right now. Turn on Autopilot in Bot knowledge.'
            : tab === 'orgs' ? 'No organisations yet. Web Scout fills this from your Organisation searches (Automation → Organisation searches).'
            : tab === 'waste' ? 'Nothing in Waste. People who say no, or never reply, land here.'
            : 'Nothing here.'}
        </div>
      ) : shown.map((o) => (
        <OppCard key={o.id} o={o} settings={settings} offering={offerings.find((x) => x.id === o.offering_id)}
          onWrite={openComposer} onContacted={markContacted} onDismiss={(x) => setStatus(x, 'dismissed')}
          onRestore={(x) => setStatus(x, 'new')} onBlock={block} onNotWaste={notWaste} onFindContact={findContact} finding={finding}
          selected={selected.has(o.id)} onSelect={toggle} />
      ))}
      {!loading && more && (
        <div className="load-more"><button className="btn" onClick={() => load(true)}>Show more ({Math.max(0, total - rows.length)} left)</button></div>
      )}


      {exporting && (
        <OpportunityExport
          tab={tab}
          offeringId={offFilter}
          offeringName={offerings.find((x) => x.id === offFilter)?.name}
          minScore={minScore}
          search={q}
          selectedIds={[...selected]}
          shownCount={shown.length}
          context={{ offerings, settings, yourName: readName() }}
          onClose={() => setExporting(false)}
          onDone={(n) => { setExporting(false); flash(`Downloaded ${n} ${n === 1 ? 'opportunity' : 'opportunities'} as CSV.`); }}
        />
      )}

      {composer && (
        <Modal wide title="Email this opportunity" onClose={() => setComposer(null)}
          footer={<>
            <button className="btn ghost" type="button" onClick={() => setComposer(null)}>Cancel</button>
            {composer.to && (
              <a className="btn" href={gmailComposeUrl({ to: composer.to, subject: composer.subject, body: composer.body })}
                target="_blank" rel="noreferrer" title="Send it yourself from Gmail instead (the app will not log it)">
                <Mail size={16} /> Open in Gmail
              </a>
            )}
            <button className="btn primary" form="composer" disabled={sending}><Mail size={16} /> {sending ? 'Sending…' : 'Send email'}</button>
          </>}>
          <form id="composer" onSubmit={send}>
            <p className="small muted" style={{ marginTop: 0 }}>
              About: <a className="link" href={composer.opp.url} target="_blank" rel="noreferrer">{composer.opp.title}</a>
            </p>
            <label className="field">
              <span>To</span>
              <input type="email" required value={composer.to} placeholder="Email from the post or the organisation's website"
                onChange={(e) => setComposer((c) => ({ ...c, to: e.target.value }))} />
              {!composer.opp.contact_email && <small className="muted">No email was published in the post. Open the source to find the right business contact.</small>}
            </label>
            <label className="field">
              <span>Subject</span>
              <input required value={composer.subject} onChange={(e) => setComposer((c) => ({ ...c, subject: e.target.value }))} />
            </label>
            <label className="field">
              <span>Message</span>
              <textarea rows={13} required value={composer.body} onChange={(e) => setComposer((c) => ({ ...c, body: e.target.value }))} />
            </label>
            <p className="small muted">Read it once and make it personal before sending. Sent from your Brevo sender address; replies come to your inbox.</p>
            {composer.error && <div className="error">{composer.error}</div>}
          </form>
        </Modal>
      )}
    </div>
  );
}
