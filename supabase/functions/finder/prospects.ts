// Client Finder: finds real organisations (Google Maps), reads their own website for official contacts,
// and checks the email can really receive mail (DNS + Hunter.io). Only verified contacts are emailed.
//
// Google's terms allow keeping only the place ID from Google Maps results, so everything saved about an
// organisation (name, email, phone) comes from its own website or Hunter.io.
// deno-lint-ignore-file no-explicit-any
import { cleanText } from "./feeds.ts";
import { fetchHtml } from "./web.ts";

export type Place = { place_id: string; website: string | null };
export type OrgSite = { name: string; description: string; emails: string[]; phones: string[]; pages: number };
export type Prospect = {
  place_id: string; website: string; domain: string; name: string; description: string;
  email: string | null; email_source: "website" | "hunter" | "apollo" | null; email_status: "verified" | "domain_ok" | "risky" | "invalid" | null;
  phone: string | null; note?: string;
};

export const domainOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };
const FREE_MAIL = /^(gmail|yahoo|ymail|rediffmail|hotmail|outlook|live|icloud|aol|proton|protonmail|zoho)\./i;

// ───────────── 1. Google Maps (Places API, Text Search) ─────────────
export async function googlePlaces(key: string, textQuery: string, max: number): Promise<Place[]> {
  const out: Place[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 3 && out.length < max; page++) {
    const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Goog-Api-Key": key,
        // only what we need: the ID (we may keep it) and the website (to read their own contact page)
        "X-Goog-FieldMask": "places.id,places.websiteUri,places.businessStatus,nextPageToken",
      },
      body: JSON.stringify({ textQuery, pageSize: Math.min(20, max - out.length), regionCode: "IN", languageCode: "en", ...(pageToken ? { pageToken } : {}) }),
      signal: AbortSignal.timeout(20000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = j?.error?.message ?? res.status;
      if (res.status === 403 || res.status === 400) throw new Error(`Google Maps: ${msg}. Check the Places API key (Places API (New) enabled, billing on).`);
      throw new Error(`Google Maps: ${msg}`);
    }
    for (const p of j.places ?? []) {
      if (p.businessStatus && p.businessStatus !== "OPERATIONAL") continue;
      out.push({ place_id: String(p.id), website: p.websiteUri ? String(p.websiteUri) : null });
    }
    pageToken = j.nextPageToken;
    if (!pageToken) break;
  }
  return out.slice(0, max);
}

// ───────────── 2. The organisation's own website ─────────────
const ROLE_ORDER = ["principal", "director", "admin", "administrator", "head", "office", "info", "contact", "enquiry", "enquiries", "inquiry", "admissions", "admission", "sales", "marketing", "projects", "business", "hello", "mail", "school", "hospital"];
const BAD_MAIL = /(noreply|no-reply|donotreply|example\.|sentry|wixpress|godaddy|@domain\.|yourdomain|email@|user@|name@|test@|\.png|\.jpg|\.gif|\.webp|\.svg)/i;

export function findEmails(html: string): string[] {
  const text = html
    .replace(/&#64;|&#x40;|\s*\[\s*at\s*\]\s*|\s*\(\s*at\s*\)\s*/gi, "@")
    .replace(/\s*\[\s*dot\s*\]\s*|\s*\(\s*dot\s*\)\s*/gi, ".");
  const found = new Set<string>();
  for (const m of text.matchAll(/mailto:([^"'?\s>]+)/gi)) found.add(decodeURIComponent(m[1]).toLowerCase());
  for (const m of text.matchAll(/[a-z0-9][\w.+-]*@[a-z0-9-]+(\.[a-z0-9-]+)+/gi)) found.add(m[0].toLowerCase());
  return [...found].map((e) => e.replace(/\.$/, "")).filter((e) => !BAD_MAIL.test(e) && e.length < 80);
}

export function findPhones(html: string): string[] {
  const text = cleanText(html.replace(/<[^>]+>/g, " "));
  const out = new Set<string>();
  for (const m of text.matchAll(/(?:\+91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}\b|(?:\+91[\s-]?|0)\d{2,4}[\s-]?\d{6,8}\b/g)) {
    const d = m[0].replace(/[^\d+]/g, "");
    if (d.replace(/\D/g, "").length >= 10) out.add(d);
  }
  return [...out].slice(0, 5);
}

// best official address: on their own domain, role addresses first (principal@, admin@, info@ …)
export function pickEmail(emails: string[], domain: string): string | null {
  const score = (e: string) => {
    const [local, host] = e.split("@");
    let s = 0;
    if (host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`)) s += 100;
    else if (FREE_MAIL.test(host)) s += 30; // many Indian schools use Gmail officially
    else s += 10;
    const role = ROLE_ORDER.findIndex((r) => local.includes(r));
    if (role >= 0) s += 50 - role;
    return s;
  };
  return [...emails].sort((a, b) => score(b) - score(a))[0] ?? null;
}

export async function readOrgSite(website: string): Promise<OrgSite> {
  const home = await fetchHtml(website);
  const title = cleanText(home.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)/i)?.[1] ?? home.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  const desc = cleanText(home.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i)?.[1] ?? "");
  let emails = findEmails(home);
  let phones = findPhones(home);
  let pages = 1;
  // a few contact / about pages on the same site
  const base = new URL(website);
  const links = [...home.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .filter((m) => /contact|reach|enquir|inquir|about|connect|get-in-touch|admission/i.test(`${m[1]} ${m[2]}`))
    .map((m) => { try { return new URL(m[1].replace(/&amp;/g, "&"), base).href; } catch { return ""; } })
    .filter((u) => u && domainOf(u) === domainOf(website));
  for (const u of [...new Set(links)].slice(0, 3)) {
    try {
      const html = await fetchHtml(u);
      emails = [...emails, ...findEmails(html)];
      phones = [...phones, ...findPhones(html)];
      pages++;
    } catch { /* page not readable */ }
  }
  const name = title.split(/\s[|\-–—:]\s/)[0].trim().slice(0, 120) || domainOf(website);
  return { name, description: desc.slice(0, 400), emails: [...new Set(emails)], phones: [...new Set(phones)], pages };
}

// ───────────── 3. Checks: can this address receive mail? ─────────────
export async function hasMx(domain: string): Promise<boolean> {
  try {
    const res = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=MX`, { signal: AbortSignal.timeout(8000) });
    const j = await res.json();
    return j?.Status === 0 && (j?.Answer ?? []).some((a: any) => a.type === 15);
  } catch {
    return false;
  }
}

export async function hunterDomain(key: string, domain: string): Promise<{ email: string; confidence: number }[]> {
  const res = await fetch(`https://api.hunter.io/v2/domain-search?domain=${encodeURIComponent(domain)}&limit=5&api_key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(15000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Hunter: ${j?.errors?.[0]?.details ?? res.status}`);
  return (j?.data?.emails ?? [])
    .map((e: any) => ({ email: String(e.value).toLowerCase(), confidence: Number(e.confidence) || 0, generic: e.type === "generic" }))
    .sort((a: any, b: any) => Number(b.generic) - Number(a.generic) || b.confidence - a.confidence);
}

export async function hunterVerify(key: string, email: string): Promise<"verified" | "risky" | "invalid"> {
  const res = await fetch(`https://api.hunter.io/v2/email-verifier?email=${encodeURIComponent(email)}&api_key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(20000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Hunter: ${j?.errors?.[0]?.details ?? res.status}`);
  const st = String(j?.data?.status ?? "");
  if (st === "valid") return "verified";
  if (st === "invalid" || st === "disposable") return "invalid";
  return "risky"; // accept_all, webmail, unknown
}

// ───────────── one organisation → a checked contact ─────────────
export async function buildProspect(place: Place, opts: { hunterKey?: string | null; hunterLeft: { credits: number } }): Promise<Prospect | null> {
  if (!place.website) return null; // without its own website we can't save anything about it (Google's terms)
  const domain = domainOf(place.website);
  if (!domain || /facebook\.com|instagram\.com|justdial|indiamart|google\./i.test(domain)) return null;
  let site: OrgSite;
  try {
    site = await readOrgSite(place.website);
  } catch (e) {
    return { place_id: place.place_id, website: place.website, domain, name: domain, description: "", email: null, email_source: null, email_status: null, phone: null, note: (e as Error).message };
  }
  let email = pickEmail(site.emails, domain);
  let source: Prospect["email_source"] = email ? "website" : null;
  let status: Prospect["email_status"] = null;

  // nothing on the website → ask Hunter.io for the domain's emails
  if (!email && opts.hunterKey && opts.hunterLeft.credits >= 1) {
    try {
      const found = await hunterDomain(opts.hunterKey, domain);
      if (found.length) opts.hunterLeft.credits -= 1;
      const best = found.find((f) => f.confidence >= 70) ?? null;
      if (best) { email = best.email; source = "hunter"; if (best.confidence >= 90) status = "verified"; }
    } catch { /* Hunter not available */ }
  }
  if (email) {
    const host = email.split("@")[1];
    if (!status && opts.hunterKey && opts.hunterLeft.credits >= 0.5) {
      try { status = await hunterVerify(opts.hunterKey, email); opts.hunterLeft.credits -= 0.5; } catch { /* fall back to DNS */ }
    }
    if (!status || status === "risky") {
      const mx = await hasMx(host);
      // found on their own website + the domain receives mail = good enough to write to
      if (!mx) status = "invalid";
      // published on their own website + the domain receives mail → fine to write to (incl. Gmail / accept-all domains)
      else if (!status || source === "website") status = source === "website" ? "domain_ok" : "risky";
    }
  }
  return {
    place_id: place.place_id, website: place.website, domain, name: site.name, description: site.description,
    email, email_source: source, email_status: status, phone: site.phones[0] ?? null,
  };
}

export const isSendable = (status: string | null | undefined) => status === "verified" || status === "domain_ok";

// ───────────── Serper.dev: Google Maps results without a Google billing account ─────────────
export async function serperPlaces(key: string, q: string, max: number): Promise<Place[]> {
  const out: Place[] = [];
  for (let page = 1; page <= 3 && out.length < max; page++) {
    const res = await fetch("https://google.serper.dev/places", {
      method: "POST",
      headers: { "X-API-KEY": key, "content-type": "application/json" },
      body: JSON.stringify({ q, gl: "in", hl: "en", page }),
      signal: AbortSignal.timeout(20000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Serper: ${j?.message ?? res.status}${res.status === 401 || res.status === 403 ? " — check the Serper API key" : ""}`);
    const list = j.places ?? [];
    for (const p of list) out.push({ place_id: String(p.placeId ?? p.cid ?? p.title), website: p.website ? String(p.website) : null });
    if (list.length < 10) break;
  }
  return out.slice(0, max);
}

// ───────────── Apollo.io: decision makers (Principal, Director, Administrator…) ─────────────
export type ApolloPerson = { id: string; first_name: string; title: string; org: string; domain: string };

export async function apolloSearch(key: string, o: { titles: string[]; location?: string | null; keywords?: string | null; max: number }): Promise<ApolloPerson[]> {
  const q = new URLSearchParams();
  for (const t of o.titles) q.append("person_titles[]", t);
  if (o.location) q.append("organization_locations[]", o.location);
  if (o.keywords) q.set("q_keywords", o.keywords);
  q.set("per_page", String(Math.min(100, o.max)));
  q.set("page", "1");
  const res = await fetch(`https://api.apollo.io/api/v1/mixed_people/api_search?${q}`, {
    method: "POST",
    headers: { "X-Api-Key": key, "content-type": "application/json", "Cache-Control": "no-cache" },
    signal: AbortSignal.timeout(25000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Apollo: ${j?.error ?? j?.message ?? res.status}${res.status === 401 || res.status === 403 ? " — check the Apollo API key (free accounts need a work email)" : ""}`);
  return (j.people ?? []).map((p: any) => {
    const org = p.organization ?? {};
    const site = String(org.primary_domain ?? org.website_url ?? "");
    return {
      id: String(p.id), first_name: String(p.first_name ?? ""), title: String(p.title ?? ""),
      org: String(org.name ?? p.organization_name ?? ""), domain: site ? domainOf(site.startsWith("http") ? site : `https://${site}`) : "",
    };
  }).filter((p: ApolloPerson) => p.id && p.org).slice(0, o.max);
}

// reveals the work email (uses Apollo credits)
export async function apolloEmail(key: string, id: string): Promise<{ email: string | null; status: string; name: string; website: string | null }> {
  const res = await fetch("https://api.apollo.io/api/v1/people/match", {
    method: "POST",
    headers: { "X-Api-Key": key, "content-type": "application/json", "Cache-Control": "no-cache" },
    body: JSON.stringify({ id, reveal_personal_emails: false, reveal_phone_number: false }),
    signal: AbortSignal.timeout(25000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Apollo: ${j?.error ?? j?.message ?? res.status}`);
  const p = j.person ?? {};
  return {
    email: p.email && !/email_not_unlocked|@domain\.com/i.test(p.email) ? String(p.email).toLowerCase() : null,
    status: String(p.email_status ?? ""),
    name: String(p.name ?? [p.first_name, p.last_name].filter(Boolean).join(" ")),
    website: p.organization?.website_url ?? null,
  };
}

// one email → verified / domain_ok / risky / invalid (Hunter when available, else the email domain's mail server)
export async function checkEmail(email: string, o: { hunterKey?: string | null; hunterLeft: { credits: number }; trusted?: boolean }): Promise<Prospect["email_status"]> {
  const host = email.split("@")[1] ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "invalid";
  if (o.hunterKey && o.hunterLeft.credits >= 0.5) {
    try {
      const st = await hunterVerify(o.hunterKey, email);
      o.hunterLeft.credits -= 0.5;
      if (st !== "risky") return st;
    } catch { /* fall back to DNS */ }
  }
  if (!(await hasMx(host))) return "invalid";
  return o.trusted ? "domain_ok" : "risky";
}
