// ─────────────────────────────────────────────────────────────
// Opportunities: the tabs, how each tab is queried, readable status
// names, and the "Download CSV" export (with email, phone and a
// one-click Gmail link for every contact).
// ─────────────────────────────────────────────────────────────
import { supabase } from '../lib/supabase';
import { csvDate, datedFilename, downloadCsv } from '../lib/csv';
import { gmailComposeUrl, isGmailAddress } from '../lib/gmail';
import { draftFor } from './drafts';

export const TABS = [
  { key: 'new', label: 'New' },
  { key: 'orgs', label: 'Organisations' },
  { key: 'bot', label: 'Bot talking' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'waste', label: 'Waste' },
  { key: 'dismissed', label: 'Not relevant' },
];

/** Tabs that hold opportunities. (Sources has its own page.) */
export const LIST_TABS = TABS;

/** Bot stages that mean "the Autopilot is talking with them". */
export const BOT_TALKING = ['emailed', 'sending', 'talking', 'human', 'waiting_owner', 'later'];

/** Add the filter for one tab to a Supabase query. */
export function tabQuery(q, tab) {
  // New = someone asking to buy (tenders, RFPs, requests); Organisations = companies found by organisation searches
  if (tab === 'new') return q.eq('status', 'new').neq('kind', 'prospect');
  if (tab === 'orgs') return q.eq('status', 'new').eq('kind', 'prospect');
  if (tab === 'bot') return q.eq('status', 'contacted').in('bot_stage', BOT_TALKING);
  if (tab === 'contacted') return q.eq('status', 'contacted').or('bot_stage.is.null,bot_stage.eq.lead,bot_stage.eq.no_email');
  return q.eq('status', tab);
}

/** Which tab an opportunity lives in, as a word people understand. */
export function statusLabel(o) {
  if (o.status === 'contacted') return BOT_TALKING.includes(o.bot_stage) ? 'Bot talking' : 'Contacted';
  if (o.status === 'new' && o.kind === 'prospect') return 'Organisations';
  return LIST_TABS.find((t) => t.key === o.status)?.label ?? o.status;
}

const AI_FIT = { yes: 'Good fit', maybe: 'Maybe', no: 'Not a fit' };
const EMAIL_STATUS = { verified: 'Verified', domain_ok: 'Domain OK', risky: 'Risky', invalid: 'Invalid' };

// ───────────── Fetching rows for the export ─────────────

const PAGE = 1000;     // Supabase returns at most 1000 rows per request
const ID_CHUNK = 150;  // ids per request when exporting a selection

async function fetchPaged(buildQuery) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await buildQuery().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

/**
 * Load the opportunities for one export scope:
 *   { scope: 'tab', tab, offeringId, minScore }  → what the current tab + filters show (no 200-row limit)
 *   { scope: 'selected', ids }                   → only the ticked cards
 *   { scope: 'all' }                             → every tab (deleted ones excluded)
 * contactOnly keeps only rows with an email or a phone number.
 */
export async function fetchForExport({ scope, tab, offeringId, minScore = 0, ids = [], contactOnly = false, search = '' }) {
  const base = () => {
    let q = supabase.from('opportunities').select('*');
    if (contactOnly) q = q.or('contact_email.not.is.null,contact_phone.not.is.null');
    return q;
  };

  let rows;
  if (scope === 'selected') {
    rows = [];
    for (let i = 0; i < ids.length; i += ID_CHUNK) {
      const { data, error } = await base().in('id', ids.slice(i, i + ID_CHUNK));
      if (error) throw new Error(error.message);
      rows.push(...(data ?? []));
    }
  } else if (scope === 'all') {
    rows = await fetchPaged(() => base().neq('status', 'deleted').order('created_at', { ascending: false }));
  } else {
    rows = await fetchPaged(() => {
      let q = tabQuery(base(), tab);
      if (offeringId) q = q.eq('offering_id', offeringId);
      if (minScore) q = q.gte('match_score', minScore);
      return q.order('match_score', { ascending: false }).order('created_at', { ascending: false });
    });
  }

  // empty strings count as "no contact" too
  if (contactOnly) rows = rows.filter((o) => (o.contact_email ?? '').trim() || (o.contact_phone ?? '').trim());
  // the search box (same fields as on the page)
  const word = scope === 'tab' ? String(search).trim().toLowerCase() : '';
  if (word) rows = rows.filter((o) => [o.title, o.org_name, o.source_name, o.summary, o.contact_email].some((v) => String(v ?? '').toLowerCase().includes(word)));
  return rows.sort((a, b) => b.match_score - a.match_score || new Date(b.created_at) - new Date(a.created_at));
}

// ───────────── The CSV columns ─────────────

/**
 * Columns of the downloaded file. Contact details come first, so the sheet
 * works as a call / email list straight away. Reorder or add columns here.
 */
export function opportunityColumns({ offerings, settings, yourName }) {
  const offeringOf = (o) => offerings.find((x) => x.id === o.offering_id);
  const gmailLink = (o) => {
    if (!o.contact_email) return '';
    const draft = draftFor(o, offeringOf(o), settings, yourName);
    return gmailComposeUrl({ to: o.contact_email, subject: draft.subject, body: draft.body });
  };

  return [
    { header: 'Organisation', value: (o) => o.org_name || (o.kind === 'prospect' ? o.title.split(' — ')[0] : '') },
    { header: 'Contact name', value: (o) => o.contact_name },
    { header: 'Contact role', value: (o) => o.contact_title },
    { header: 'Email', value: (o) => o.contact_email },
    { header: 'Gmail address?', value: (o) => (o.contact_email ? (isGmailAddress(o.contact_email) ? 'Yes' : 'No') : '') },
    { header: 'Email check', value: (o) => EMAIL_STATUS[o.email_status] ?? o.email_status },
    { header: 'Phone', value: (o) => o.contact_phone },
    { header: 'Open in Gmail (ready-to-send email)', value: gmailLink },
    { header: 'Opportunity', value: (o) => o.title },
    { header: 'Type', value: (o) => (o.kind === 'prospect' ? 'Organisation' : 'Requirement') },
    { header: 'Offering', value: (o) => offeringOf(o)?.name },
    { header: 'Match %', value: (o) => o.match_score },
    { header: 'AI check', value: (o) => (o.ai_fit ? `${AI_FIT[o.ai_fit] ?? o.ai_fit}${o.ai_reason ? ` — ${o.ai_reason}` : ''}` : '') },
    { header: 'Status', value: statusLabel },
    { header: 'Budget', value: (o) => o.budget },
    { header: 'Deadline', value: (o) => csvDate(o.deadline) },
    { header: 'Source', value: (o) => o.source_name },
    { header: 'Link', value: (o) => o.url },
    { header: 'Found on', value: (o) => csvDate(o.published_at || o.created_at) },
    { header: 'Emailed on', value: (o) => csvDate(o.sent_at) },
    { header: 'Matched words', value: (o) => o.matched },
    { header: 'Summary', value: (o) => (o.summary ?? '').replace(/\s+/g, ' ').trim() },
  ];
}

/** Fetch, build and download the CSV. Returns how many rows were saved. */
export async function exportOpportunitiesCsv(options, context) {
  const rows = await fetchForExport(options);
  if (!rows.length) return 0;
  const name = options.scope === 'all' ? 'opportunities-all'
    : options.scope === 'selected' ? 'opportunities-selected'
    : `opportunities-${options.tab}`;
  downloadCsv(datedFilename(name), opportunityColumns(context), rows);
  return rows.length;
}
