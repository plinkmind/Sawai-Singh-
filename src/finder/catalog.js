// ─────────────────────────────────────────────────────────────
// The catalogue of DIRECT SOURCES shown in Automation → Sources.
//
// A direct source is one place where buyers post what they need (a tender portal,
// an enquiry inbox, a community). Each one is a row with an on/off switch.
//
// TO ADD A SOURCE: copy one entry below and change it. Nothing else to edit.
//
//   id      unique, never change it afterwards (it is saved with the source)
//   group   which heading it appears under (see GROUPS)
//   name    what the user sees
//   about   one short line: what it finds
//   type    how it is read:
//             'page' — a public page that lists items; new items are picked up
//                      (url, and follow: true to also read each item's own page)
//             'feed' — an RSS / Atom feed (url)
//             'api'  — a JSON API (url with {query} where search words go, plus api: {…})
//   key     only for sources that need the user's own key:
//             { label, help }  → the card asks for it once, stores it on the server
//             extra: [{ name, label }] → other account details the platform wants in the
//             address (e.g. a user id). Write them in url as {name}; they are not secret.
//   isNew   true → shows a "New" label until you have tried it with Test
//   api     for type 'api' (all optional except when the API is unusual):
//             auth: 'none' | 'header' | 'bearer' | 'query', auth_name, method, body,
//             items_path, map: { title, url, summary, date, email, phone, id, … },
//             url_template, every_hours, trust_all
//           "A|B" in a map field means "A, or B when A is empty".
//
// Before adding a 'page' source, check the site allows automated reading (robots.txt);
// the finder refuses pages that don't. Use Test on the row to see what it reads.
// ─────────────────────────────────────────────────────────────
import { API_TEMPLATES, STATE_PORTALS } from './platforms.js';

export const GROUPS = [
  { id: 'tenders', name: 'Tenders — India', about: 'Government buyers publishing what they need.' },
  { id: 'states', name: 'State tender portals', about: 'Turn on every state you sell in.' },
  { id: 'world', name: 'Tenders — international', about: 'For selling outside India.' },
  { id: 'enquiries', name: 'Your enquiry inboxes', about: 'Buyers who already wrote to you. Each arrives with name, phone and email.' },
  { id: 'signals', name: 'Projects and signals', about: 'Signs that a company needs you soon.' },
];

const tpl = (id) => API_TEMPLATES.find((t) => t.id === id);
// an API template (platforms.js) as a catalogue entry
const fromTemplate = (id, extra) => {
  const t = tpl(id);
  return {
    id, type: 'api', url: t.url,
    api: {
      template: id, method: t.method ?? 'GET', body: t.body ?? '', auth: t.auth, auth_name: t.auth_name, every_hours: t.every_hours,
      url_template: t.url_template ?? '', items_path: t.items_path ?? '', map: t.map ?? {}, trust_all: !!t.trust_all,
    },
    ...extra,
  };
};

export const CATALOG = [
  // ── Government tenders (India) ──
  { id: 'cppp', group: 'tenders', name: 'CPPP — all central and state tenders', type: 'page',
    about: 'Latest active tenders collected by the Central Public Procurement Portal.',
    url: 'https://eprocure.gov.in/cppp/latestactivetendersnew/cpppdata' },
  { id: 'nicep', group: 'tenders', name: 'Central eProcurement (ministries and PSUs)', type: 'page',
    about: 'Latest tenders of central ministries and public sector companies.',
    url: 'https://eprocure.gov.in/eprocure/app' },
  { id: 'defproc', group: 'tenders', name: 'Defence eProcurement', type: 'page',
    about: 'Latest tenders of the Ministry of Defence.',
    url: 'https://defproc.gov.in/nicgep/app' },
  { id: 'idex', group: 'tenders', name: 'iDEX — defence innovation challenges', type: 'page', follow: true,
    about: 'Open challenges for startups; each challenge page is read for its problem statements.',
    url: 'https://idex.gov.in/challenges' },

  // ── State portals (one entry per state, from platforms.js) ──
  ...STATE_PORTALS.map((st) => ({
    id: `state-${st.code}`, group: 'states', name: st.name, type: 'page',
    about: `Latest tenders on the ${st.name} eProcurement portal.`, url: st.url,
  })),

  // ── International ──
  { id: 'ted', group: 'world', name: 'TED — European Union', type: 'api', isNew: true,
    about: 'Public tenders from all EU member states. Free, no key.',
    url: 'https://api.ted.europa.eu/v3/notices/search',
    api: {
      auth: 'none', method: 'POST', every_hours: 12, items_path: 'notices',
      body: '{"query": "FT ~ \\"{query}\\" SORT BY publication-date DESC", "fields": ["publication-number", "notice-title", "buyer-name", "publication-date", "deadline-receipt-tender-date-lot"], "limit": 40}',
      map: { title: 'notice-title.eng|notice-title.fra|notice-title.deu', date: 'publication-date', id: 'publication-number' },
      url_template: 'https://ted.europa.eu/en/notice/-/detail/{publication-number}',
    } },
  { id: 'uk-fts', group: 'world', name: 'UK — Find a Tender', type: 'api', isNew: true,
    about: 'UK public sector tenders published in the last 7 days. Free, no key.',
    url: 'https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?stages=tender&limit=100&updatedFrom={since_iso}',
    api: {
      auth: 'none', every_hours: 12, items_path: 'releases',
      map: { title: 'tender.title', summary: 'tender.description', date: 'date', id: 'id', company: 'buyer.name', budget: 'tender.value.amount' },
      url_template: 'https://www.find-tender.service.gov.uk/Notice/{id}',
    } },
  { id: 'samgov', group: 'world', name: 'SAM.gov — United States', type: 'api', isNew: true,
    about: 'US federal contract opportunities from the last 30 days. Checked once a day (the free key allows few calls).',
    url: 'https://api.sam.gov/opportunities/v2/search?postedFrom={from_us}&postedTo={to_us}&limit=100&title={query}',
    key: { label: 'SAM.gov public API key', help: 'Free: sign in at sam.gov → Account Details → Public API Key.' },
    api: {
      auth: 'query', auth_name: 'api_key', every_hours: 24, items_path: 'opportunitiesData',
      map: { title: 'title', url: 'uiLink', summary: 'fullParentPathName|type', date: 'postedDate', id: 'noticeId', email: 'pointOfContact.0.email', phone: 'pointOfContact.0.phone', name: 'pointOfContact.0.fullName' },
    } },
  { id: 'worldbank', group: 'world', name: 'World Bank — procurement notices', type: 'api', isNew: true,
    about: 'Tenders and requests for expressions of interest on World Bank funded projects. Free, no key.',
    url: 'https://search.worldbank.org/api/v2/procnotices?format=json&qterm={query}&rows=40&srt=submission_date&order=desc',
    api: {
      auth: 'none', every_hours: 12,
      map: { title: 'bid_description|project_name|notice_type', summary: 'notice_text|bid_description|project_name', date: 'submission_date|noticedate', email: 'contact_email', phone: 'contact_phone_no', company: 'contact_organization', id: 'id' },
      url_template: 'https://projects.worldbank.org/en/projects-operations/procurement-detail/{id}',
    } },

  // ── Your enquiry inboxes ──
  fromTemplate('indiamart', { group: 'enquiries', name: 'IndiaMART — your enquiries and buy leads',
    about: 'For paid IndiaMART sellers. Every enquiry arrives with name, phone and email.',
    key: { label: 'IndiaMART CRM key', help: 'seller.indiamart.com → Lead Manager → ⋮ → Import/Export Leads → Pull API → Generate Key' } }),

  { id: 'tradeindia', group: 'enquiries', name: 'TradeIndia — your inquiries', type: 'api', isNew: true,
    about: 'Inquiries sent to your TradeIndia seller account.',
    url: 'https://www.tradeindia.com/utils/my_inquiry.html?userid={userid}&profile_id={profile_id}&from_date={from_ymd}&to_date={to_ymd}',
    key: {
      label: 'TradeIndia key', help: 'TradeIndia → My Profile → Inquiries & Contacts → My Inquiry API shows all three.',
      extra: [{ name: 'userid', label: 'User ID' }, { name: 'profile_id', label: 'Profile ID' }],
    },
    api: {
      auth: 'query', auth_name: 'key', every_hours: 1, trust_all: true,
      map: { title: 'subject|product_name', summary: 'message', date: 'generated_date', id: 'rfi_id', email: 'sender_email', phone: 'sender_mobile', name: 'sender_name', company: 'sender_co' },
      url_template: 'https://www.tradeindia.com/my-tradeindia/#inquiry-{rfi_id}',
    } },

  // ── News, hiring and communities ──
  fromTemplate('gnews', { group: 'signals', name: 'GNews — news search',
    about: 'News from many publishers about tenders, new projects and expansions.',
    key: { label: 'GNews API key', help: 'Free key at gnews.io (daily request limit).' } }),
  fromTemplate('serpapi_jobs', { group: 'signals', name: 'Hiring signals — Google Jobs',
    about: 'Companies hiring for the skills you sell (from Indeed, LinkedIn, Naukri…) may outsource the work.',
    key: { label: 'SerpApi key', help: 'Key at serpapi.com. Small free plan, so it is checked once a day.' } }),
  { id: 'hackernews', group: 'signals', name: 'Hacker News — posts asking for vendors', type: 'api', isNew: true,
    about: 'New posts on Hacker News that mention what you sell. Free, no key. Mostly technology buyers worldwide.',
    url: 'https://hn.algolia.com/api/v1/search_by_date?query={query}&tags=story&hitsPerPage=30',
    api: { auth: 'none', every_hours: 6, items_path: 'hits', map: { title: 'title', url: 'url', summary: 'story_text', date: 'created_at', id: 'objectID' }, url_template: 'https://news.ycombinator.com/item?id={objectID}' } },
];

// kinds the database knows ('page' → webpage, 'feed' → rss)
const KIND = { page: 'webpage', feed: 'rss', api: 'api' };

/** "Free, no key" | "Needs your key" | "Needs your seller account" — what it takes to turn a source on. */
export const needOf = (entry) => (!entry.key ? 'free' : entry.group === 'enquiries' ? 'account' : 'key');

/**
 * The database row for a catalogue entry (table opportunity_sources).
 * extra = the account details asked for by key.extra, e.g. { userid: '123' }; they go into the address.
 */
export function sourceRow(entry, extra = {}) {
  let url = entry.url;
  for (const f of entry.key?.extra ?? []) url = url.split(`{${f.name}}`).join(encodeURIComponent(String(extra[f.name] ?? '').trim()));
  return {
    name: entry.name, kind: KIND[entry.type], url, follow: !!entry.follow, preset: entry.id, active: true,
    ...(entry.type === 'api' ? { api: { ...entry.api, has_key: false } } : {}),
  };
}

/** The saved source that belongs to a catalogue entry, if it was ever turned on. */
export function savedFor(entry, rows) {
  return rows.find((r) => r.preset === entry.id)
    // connected before the catalogue existed: through "Connect an API" with the same template
    ?? (entry.api?.template ? rows.find((r) => r.kind === 'api' && r.api?.template === entry.api.template) : undefined);
}

/** Sources the user added themselves: everything that is neither automatic nor from the catalogue. */
export function ownSources(rows) {
  const used = new Set(CATALOG.map((e) => savedFor(e, rows)?.id).filter(Boolean));
  return rows.filter((r) => !r.auto && !used.has(r.id));
}
