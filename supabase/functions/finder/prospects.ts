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
export async function googlePlaces(key: string, textQuery: string, max: number, region = "IN"): Promise<Place[]> {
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
      body: JSON.stringify({ textQuery, pageSize: Math.min(20, max - out.length), regionCode: region.toUpperCase(), languageCode: "en", ...(pageToken ? { pageToken } : {}) }),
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
  // tel: links work in every country ("tel:+1 416 555 0100", "tel:+49 30 1234567", "tel:+971 4 123 4567")
  for (const m of html.matchAll(/href\s*=\s*["']tel:([^"']+)["']/gi)) {
    const d = decodeURIComponent(m[1]).replace(/[^\d+]/g, "");
    if (d.replace(/\D/g, "").length >= 8) out.add(d);
  }
  // numbers written with a country code: +1 (416) 555-0100, +44 20 7946 0958, +971 4 123 4567
  for (const m of text.matchAll(/\+(?:1|2\d|3\d|4\d|5\d|6\d|7|8\d|9\d{1,2})[\s.\-()]*\d[\d\s.\-()]{6,16}\d/g)) {
    const d = m[0].replace(/[^\d+]/g, "");
    if (d.length >= 10 && d.length <= 16 && !d.startsWith("+91")) out.add(d);
  }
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
export async function serperPlaces(key: string, q: string, max: number, gl = "in"): Promise<Place[]> {
  const out: Place[] = [];
  for (let page = 1; page <= 3 && out.length < max; page++) {
    const res = await fetch("https://google.serper.dev/places", {
      method: "POST",
      headers: { "X-API-KEY": key, "content-type": "application/json" },
      body: JSON.stringify({ q, gl: gl.toLowerCase(), hl: "en", page }),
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

// ───────────── OpenStreetMap: real organisations, free, no API key ─────────────
// OpenStreetMap is a public map anyone can use (data © OpenStreetMap contributors, ODbL licence).
// Many schools, hospitals, hotels and offices there list their phone, email and website.
// 1. Nominatim turns the city into an area   2. Overpass lists every matching place inside it.

const OSM_UA = "PlinkMindSales/1.0 (+https://plinkmind.world)";

// what people type → OpenStreetMap tags. Add rows here to support more kinds of organisations.
export const OSM_KINDS: { label: string; words: RegExp; tags: string[] }[] = [
  { label: "Schools", words: /\b(schools?|cbse|icse|k-?12|pre-?school|play ?school|kindergarten)\b/i, tags: ['"amenity"="school"', '"amenity"="kindergarten"'] },
  { label: "Colleges & universities", words: /\b(colleges?|univer[cs]it(y|ies)|institutes?|polytechnic|engineering|medical college|nursing)\b/i, tags: ['"amenity"="college"', '"amenity"="university"'] },
  { label: "Coaching & training centres", words: /\b(coaching|tuition|training (centre|center)s?|academ(y|ies)|skill)\b/i, tags: ['"amenity"="training"', '"office"="educational_institution"', '"amenity"="prep_school"'] },
  { label: "Hospitals", words: /\b(hospitals?|multi-?speciality|healthcare|medical)\b/i, tags: ['"amenity"="hospital"'] },
  { label: "Clinics", words: /\b(clinics?|diagnostic|dental|dentists?|doctors?|physiotherapy|nursing homes?)\b/i, tags: ['"amenity"="clinic"', '"healthcare"="clinic"', '"amenity"="dentist"'] },
  { label: "Real estate", words: /\b(real ?estate|builders?|developers?|property|properties|realtors?|estate agents?)\b/i, tags: ['"office"="estate_agent"', '"office"="property_management"', '"craft"="builder"'] },
  { label: "Construction companies", words: /\b(construction|contractors?|civil engineering|infrastructure)\b/i, tags: ['"office"="construction_company"', '"craft"="builder"', '"office"="engineer"'] },
  { label: "Architects & interiors", words: /\b(architects?|interiors?|interior designers?)\b/i, tags: ['"office"="architect"', '"shop"="interior_decoration"'] },
  { label: "Hotels & resorts", words: /\b(hotels?|resorts?|hospitality)\b/i, tags: ['"tourism"="hotel"', '"leisure"="resort"'] },
  { label: "Museums & attractions", words: /\b(museums?|galler(y|ies)|attractions?|science (centre|center)s?|planetarium)\b/i, tags: ['"tourism"="museum"', '"tourism"="gallery"', '"tourism"="attraction"'] },
  { label: "Malls & showrooms", words: /\b(malls?|showrooms?|retail|car dealers?)\b/i, tags: ['"shop"="mall"', '"shop"="car"', '"shop"="department_store"'] },
  { label: "Event venues", words: /\b(events?|exhibitions?|convention|banquet|venues?)\b/i, tags: ['"amenity"="events_venue"', '"amenity"="conference_centre"', '"amenity"="exhibition_centre"'] },
  // "companies" alone is too broad for the map (it would list every office), so only factories / industry are searched here
  { label: "Factories & industry", words: /\b(manufactur\w*|industr(y|ies|ial)|factor(y|ies))\b/i, tags: ['"man_made"="works"', '"industrial"~"."'] },
  { label: "Government offices", words: /\b(government|govt|municipal|department|ministry|district office)\b/i, tags: ['"office"="government"', '"amenity"="townhall"'] },
  { label: "NGOs", words: /\b(ngos?|non-?profits?|foundations?|charit(y|ies)|trusts?)\b/i, tags: ['"office"="ngo"', '"office"="foundation"', '"office"="charity"'] },
];

/** Which kinds of places a search like "CBSE schools" means. Empty when nothing matches. */
export const osmKindsFor = (query: string) => OSM_KINDS.filter((k) => k.words.test(query ?? ""));

export type OsmOrg = {
  id: string; name: string; website: string | null; email: string | null; phone: string | null; city: string | null; kind: string;
};

// ── Where to search: a city (a box around it) or a whole state (its boundary) ──
// Big Indian cities and all states are built in, so searching them never depends on an outside lookup.
// Anything else goes to Nominatim (OpenStreetMap's city lookup), then to a name search on the map itself.
type SearchArea = { pre: string; filter: string; name: string; wide: boolean };

const CITY_ALIASES: Record<string, string> = {
  bangalore: "bengaluru", bombay: "mumbai", calcutta: "kolkata", madras: "chennai", gurgaon: "gurugram", "new delhi": "delhi",
  trivandrum: "thiruvananthapuram", cochin: "kochi", ernakulam: "kochi", calicut: "kozhikode", pondicherry: "puducherry",
  baroda: "vadodara", poona: "pune", mysore: "mysuru", mangalore: "mangaluru", benares: "varanasi", banaras: "varanasi",
  allahabad: "prayagraj", vizag: "visakhapatnam", "navi-mumbai": "navi mumbai", orissa: "odisha", pondy: "puducherry",
  "j&k": "jammu and kashmir", "jammu & kashmir": "jammu and kashmir", "ncr": "delhi", "delhi ncr": "delhi",
};

// centre latitude, longitude and half the box size in degrees (0.15° ≈ 16 km)
const INDIA_CITIES: Record<string, [number, number, number]> = {
  delhi: [28.6139, 77.209, 0.25], mumbai: [19.076, 72.8777, 0.22], bengaluru: [12.9716, 77.5946, 0.22], chennai: [13.0827, 80.2707, 0.2],
  kolkata: [22.5726, 88.3639, 0.2], hyderabad: [17.385, 78.4867, 0.22], pune: [18.5204, 73.8567, 0.18], ahmedabad: [23.0225, 72.5714, 0.18],
  jaipur: [26.9124, 75.7873, 0.16], surat: [21.1702, 72.8311, 0.15], lucknow: [26.8467, 80.9462, 0.16], kanpur: [26.4499, 80.3319, 0.14],
  nagpur: [21.1458, 79.0882, 0.14], indore: [22.7196, 75.8577, 0.14], bhopal: [23.2599, 77.4126, 0.14], patna: [25.5941, 85.1376, 0.13],
  vadodara: [22.3072, 73.1812, 0.13], ludhiana: [30.901, 75.8573, 0.13], agra: [27.1767, 78.0081, 0.13], nashik: [19.9975, 73.7898, 0.13],
  varanasi: [25.3176, 82.9739, 0.12], chandigarh: [30.7333, 76.7794, 0.12], coimbatore: [11.0168, 76.9558, 0.14], kochi: [9.9312, 76.2673, 0.14],
  thiruvananthapuram: [8.5241, 76.9366, 0.13], kozhikode: [11.2588, 75.7804, 0.12], thrissur: [10.5276, 76.2144, 0.1], visakhapatnam: [17.6868, 83.2185, 0.14],
  guwahati: [26.1445, 91.7362, 0.13], bhubaneswar: [20.2961, 85.8245, 0.13], dehradun: [30.3165, 78.0322, 0.12], noida: [28.5355, 77.391, 0.1],
  gurugram: [28.4595, 77.0266, 0.12], ghaziabad: [28.6692, 77.4538, 0.1], faridabad: [28.4089, 77.3178, 0.1], jodhpur: [26.2389, 73.0243, 0.12],
  udaipur: [24.5854, 73.7125, 0.1], kota: [25.2138, 75.8648, 0.1], ajmer: [26.4499, 74.6399, 0.1], bikaner: [28.0229, 73.3119, 0.1],
  raipur: [21.2514, 81.6296, 0.12], ranchi: [23.3441, 85.3096, 0.12], amritsar: [31.634, 74.8723, 0.1], mysuru: [12.2958, 76.6394, 0.1],
  mangaluru: [12.9141, 74.856, 0.1], madurai: [9.9252, 78.1198, 0.12], vijayawada: [16.5062, 80.648, 0.11], srinagar: [34.0837, 74.7973, 0.12],
  jammu: [32.7266, 74.857, 0.1], shimla: [31.1048, 77.1734, 0.08], puducherry: [11.9416, 79.8083, 0.08], gwalior: [26.2183, 78.1828, 0.1],
  jabalpur: [23.1815, 79.9864, 0.1], meerut: [28.9845, 77.7064, 0.1], aurangabad: [19.8762, 75.3433, 0.1], rajkot: [22.3039, 70.8022, 0.1],
  thane: [19.2183, 72.9781, 0.1], "navi mumbai": [19.033, 73.0297, 0.1], prayagraj: [25.4358, 81.8463, 0.1], panaji: [15.4909, 73.8278, 0.07],
  hubli: [15.3647, 75.124, 0.1], belgaum: [15.8497, 74.4977, 0.08], tiruchirappalli: [10.7905, 78.7047, 0.1],
  salem: [11.6643, 78.146, 0.1], warangal: [17.9689, 79.5941, 0.1], guntur: [16.3067, 80.4365, 0.09], nellore: [14.4426, 79.9865, 0.08],
  jamshedpur: [22.8046, 86.2029, 0.1], dhanbad: [23.7957, 86.4304, 0.09], siliguri: [26.7271, 88.3953, 0.08], cuttack: [20.4625, 85.883, 0.08],
};

// OpenStreetMap names of Indian states and union territories (searched by their whole boundary)
const INDIA_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand",
  "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan",
  "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal", "Jammu and Kashmir", "Ladakh",
];

const boxArea = (lat: number, lon: number, half: number, name: string): SearchArea =>
  ({ pre: "", filter: `(${lat - half},${lon - half},${lat + half},${lon + half})`, name, wide: false });

const cleanPlace = (s: string) => s.toLowerCase().replace(/\b(city|district|dist\.?|metro|india)\b/g, " ").replace(/[^a-z&\- ]+/g, " ").replace(/\s+/g, " ").trim();
const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

async function searchArea(input: string): Promise<SearchArea> {
  const key = CITY_ALIASES[cleanPlace(input)] ?? cleanPlace(input);
  if (!key) throw new Error("Add a city or state, e.g. Jaipur or Kerala.");

  const city = INDIA_CITIES[key];
  if (city) return boxArea(city[0], city[1], city[2], titleCase(key));

  const state = INDIA_STATES.find((st) => st.toLowerCase() === key);
  if (state) return { pre: `area["name"="${state}"]["admin_level"="4"]->.a;`, filter: "(area.a)", name: state, wide: true };

  // not built in: ask Nominatim (it may refuse requests from cloud servers; then we fall through)
  let note = "";
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=in&q=${encodeURIComponent(input)}`;
    const res = await fetch(url, { headers: { "User-Agent": OSM_UA, "Accept-Language": "en" }, signal: AbortSignal.timeout(12000) });
    if (res.ok) {
      const hit = (await res.json().catch(() => []))?.[0];
      if (hit?.lat) {
        const bb = (hit.boundingbox ?? []).map(Number);
        const half = bb.length === 4 ? Math.min(0.25, Math.max(0.05, (bb[1] - bb[0]) / 2, (bb[3] - bb[2]) / 2)) : 0.12;
        return boxArea(Number(hit.lat), Number(hit.lon), half, String(hit.display_name ?? input).split(",")[0]);
      }
      note = "not found by the city lookup";
    } else {
      note = `city lookup answered HTTP ${res.status}`;
    }
  } catch (e) {
    note = `city lookup did not answer (${(e as Error).message})`;
  }
  // last try: a town / district boundary with this name, straight from the map
  const safe = titleCase(key).replace(/[^A-Za-z -]/g, "");
  return { pre: `area["name"~"^${safe}$",i]["boundary"="administrative"]["admin_level"~"^(5|6|7|8)$"]->.a;`, filter: "(area.a)", name: `${safe} (${note})`, wide: true };
}

const pickTag = (t: Record<string, string>, ...keys: string[]) => keys.map((k) => t[k]).find((v) => v && String(v).trim()) ?? null;

export async function osmPlaces(query: string, city: string, max: number): Promise<OsmOrg[]> {
  const kinds = osmKindsFor(query);
  if (!kinds.length) {
    throw new Error(`OpenStreetMap needs a kind of organisation in the search, e.g. ${OSM_KINDS.slice(0, 6).map((k) => k.label.toLowerCase()).join(", ")}.`);
  }
  if (!city?.trim()) throw new Error("Add a city or state for OpenStreetMap searches, e.g. Jaipur or Kerala.");
  const a = await searchArea(city.trim());
  const parts = kinds.flatMap((k) => k.tags.map((t) => `nwr[${t}]["name"]${a.filter};`)).join("\n");
  // a whole state takes longer for the map server to search
  const ql = `[out:json][timeout:${a.wide ? 80 : 40}];\n${a.pre}\n(\n${parts}\n);\nout tags center 1500;`;

  let j: any = null;
  // two public Overpass servers: try the second if the first is busy
  for (const server of ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://overpass.private.coffee/api/interpreter"]) {
    try {
      const res = await fetch(server, {
        method: "POST",
        headers: { "User-Agent": OSM_UA, "content-type": "application/x-www-form-urlencoded" },
        body: `data=${encodeURIComponent(ql)}`,
        signal: AbortSignal.timeout(50000),
      });
      if (res.ok) { j = await res.json(); break; }
    } catch { /* try the next server */ }
  }
  if (!j) throw new Error("OpenStreetMap's free map servers are busy right now. This search is tried again in about an hour.");
  if (!(j.elements ?? []).length && a.name.includes("(")) {
    throw new Error(`Could not find the place "${city}" on OpenStreetMap (${a.name.split("(")[1].replace(")", "")}). Try the nearest big city, e.g. Jaipur, Kochi, Bengaluru.`);
  }

  const kindOf = (t: Record<string, string>) =>
    kinds.find((k) => k.tags.some((tag) => { const [key, val] = tag.replaceAll('"', "").split("="); return t[key] === val; }))?.label ?? kinds[0].label;

  const orgs: OsmOrg[] = (j.elements ?? []).map((e: any) => {
    const t = e.tags ?? {};
    let website = pickTag(t, "website", "contact:website", "url");
    if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
    const email = pickTag(t, "email", "contact:email")?.split(/[;,\s]+/)[0]?.toLowerCase() ?? null;
    const phone = pickTag(t, "phone", "contact:phone", "contact:mobile", "mobile")?.split(/[;,]/)[0]?.trim() ?? null;
    return { id: `${e.type}/${e.id}`, name: String(t.name).trim(), website, email, phone, city: t["addr:city"] ?? a.name.split(" (")[0], kind: kindOf(t) };
  });
  // most useful first: email, then phone, then a website we can read for contacts
  const rank = (o: OsmOrg) => (o.email ? 4 : 0) + (o.phone ? 2 : 0) + (o.website ? 1 : 0);
  const seen = new Set<string>();
  // sort first, so when one organisation is on the map twice we keep the entry with the best contact details
  return orgs
    .filter((o) => o.name && rank(o) > 0)
    .sort((x, y) => rank(y) - rank(x))
    .filter((o) => { const k = o.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, max);
}

/** A contact we can actually use: a working email, or a phone number. */
export const hasUsableContact = (r: { email?: string | null; email_status?: string | null; phone?: string | null }) =>
  (!!r.email && r.email_status !== "invalid") || !!(r.phone && r.phone.replace(/\D/g, "").length >= 8);
