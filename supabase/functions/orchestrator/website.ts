// Website intelligence: reads a customer's own website and works out what the
// company sells, to whom and where. The result is the business profile and the
// ideal customer profile the agents work from.
//
// Rules it keeps:
//   • only public pages of the customer's own site, robots.txt respected, a dozen pages at most
//   • never private or internal network addresses
//   • nothing is invented: with an AI model the answer must come from the page text
//     (prices are dropped unless the same number is on the site); without one, a
//     simpler rule-based reading is used and marked as such
// deno-lint-ignore-file no-explicit-any
import { aiChat, type AIConfig, parseJsonLoose } from "./ai.ts";

export const BOT_NAME = "PlinkMindBot";
const UA = `Mozilla/5.0 (compatible; ${BOT_NAME}/1.0; website analysis requested by the site owner)`;
const MAX_PAGES = 12;
// A page larger than this is not refused: its first part is read (the text that
// matters is near the top; the rest is usually inlined images, styles or scripts).
const MAX_BYTES = 5_000_000;

async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(await res.arrayBuffer()).slice(0, max);
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  if (total >= max) await reader.cancel().catch(() => {});
  const out = new Uint8Array(Math.min(total, max));
  let at = 0;
  for (const c of chunks) {
    if (at >= out.length) break;
    out.set(c.subarray(0, out.length - at), at);
    at += c.byteLength;
  }
  return out;
}

// ───────────── safe addresses ─────────────
const PRIVATE_HOST = /^(localhost|.*\.local|.*\.localhost|.*\.internal|.*\.lan|.*\.home|.*\.corp)$/i;

function privateIp(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h.includes(":")) return true; // IPv6 literals: not needed for a public website
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return /^\d+$/.test(h) || /^0x/i.test(h); // decimal / hex forms of an IP address
  return true; // a public website has a name, not a bare IP address
}

// Throws unless url is an ordinary public web address.
export function safeUrl(input: string): URL {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`);
  } catch {
    throw new Error("That is not a valid website address.");
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error("The address must start with https://");
  if (u.username || u.password) throw new Error("The address must not contain a user name or password.");
  if (u.port && !["80", "443"].includes(u.port)) throw new Error("Only standard web addresses can be read.");
  const host = u.hostname.toLowerCase();
  if (!host.includes(".") || PRIVATE_HOST.test(host) || privateIp(host)) throw new Error("Only public website addresses can be read.");
  u.hash = "";
  return u;
}

// ───────────── robots.txt ─────────────
export function parseRobots(txt: string): { allow: string[]; disallow: string[] } {
  const groups: { agents: string[]; allow: string[]; disallow: string[] }[] = [];
  let cur: { agents: string[]; allow: string[]; disallow: string[] } | null = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, "").trim().match(/^([\w-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const field = m[1].toLowerCase();
    const value = m[2].trim();
    if (field === "user-agent") {
      if (!cur || !lastWasAgent) { cur = { agents: [], allow: [], disallow: [] }; groups.push(cur); }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (!cur) continue;
      if (field === "disallow" && value) cur.disallow.push(value);
      if (field === "allow" && value) cur.allow.push(value);
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && BOT_NAME.toLowerCase().includes(a)));
  const pick = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  return { allow: pick.flatMap((g) => g.allow), disallow: pick.flatMap((g) => g.disallow) };
}

const ruleMatches = (rule: string, path: string) =>
  new RegExp("^" + rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$")).test(path);

export function robotsAllow(rules: { allow: string[]; disallow: string[] }, path: string): boolean {
  const longest = (list: string[]) => Math.max(-1, ...list.filter((r) => ruleMatches(r, path)).map((r) => r.length));
  return longest(rules.allow) >= longest(rules.disallow);
}

// ───────────── fetching ─────────────
type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

// Follows redirects by hand so every hop is checked (a public address must not lead to a private one).
async function fetchText(fetcher: Fetcher, url: string, accept: string): Promise<{ text: string; finalUrl: string; type: string } | null> {
  let current = safeUrl(url);
  for (let hop = 0; hop < 4; hop++) {
    const res = await fetcher(current.href, {
      headers: { "User-Agent": UA, Accept: accept },
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      await res.body?.cancel().catch(() => {});
      if (!loc) return null;
      current = safeUrl(new URL(loc, current).href);
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      if (res.status === 404) return null;
      throw new Error(`answered ${res.status}`);
    }
    const type = res.headers.get("content-type") ?? "";
    const buf = await readCapped(res, MAX_BYTES);
    return { text: new TextDecoder().decode(buf), finalUrl: current.href, type };
  }
  throw new Error("too many redirects");
}

// ───────────── reading one page ─────────────
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—", hellip: "…", rupee: "₹" };
export const cleanText = (s: string) =>
  (s ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n) || 32))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16) || 32))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, " ")
    .trim();

const stripNoise = (html: string) =>
  html.replace(/data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g, "").replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|svg|iframe|template)\b[\s\S]*?<\/\1>/gi, " ");

export type PageKind = "home" | "about" | "services" | "products" | "pricing" | "cases" | "industries" | "faq" | "contact" | "other";
const KINDS: [PageKind, RegExp][] = [
  ["pricing", /\b(pricing|prices?|plans?|packages?|rates?|tariff|fees?)\b/i],
  ["services", /\b(services?|solutions?|what[- ]we[- ]do|offerings?|capabilit(y|ies)|expertise)\b/i],
  ["products", /\b(products?|platform|features?|catalog(ue)?|shop|store)\b/i],
  ["cases", /\b(case[- ]stud(y|ies)|portfolio|projects?|our[- ]work|work|clients?|customers?|testimonials?|success[- ]stor(y|ies))\b/i],
  ["industries", /\b(industr(y|ies)|sectors?|who[- ]we[- ]serve|use[- ]cases?|markets?)\b/i],
  ["about", /\b(about|company|who[- ]we[- ]are|our[- ]story|team|mission)\b/i],
  ["faq", /\b(faqs?|questions|help|support)\b/i],
  ["contact", /\b(contact|reach[- ]us|get[- ]in[- ]touch|locations?|offices?)\b/i],
];
const SKIP = /\b(login|log-in|signin|sign-in|signup|sign-up|register|cart|checkout|account|privacy|terms|cookie|legal|disclaimer|sitemap|careers?|jobs?|blog|news|press|events?|tag|category|author|feed|wp-|cdn-cgi|search)\b/i;
const PRIORITY: PageKind[] = ["services", "products", "about", "pricing", "industries", "cases", "faq", "contact", "other"];

export function pageKind(path: string, linkText = ""): PageKind {
  const p = path.toLowerCase().replace(/[_/]+/g, " ").trim();
  if (!p) return "home";
  for (const [k, re] of KINDS) if (re.test(p)) return k;
  for (const [k, re] of KINDS) if (re.test(linkText)) return k;
  return "other";
}

export type Page = {
  url: string; kind: PageKind; title: string; description: string; siteName: string;
  headings: string[]; sections: { heading: string; text: string }[]; text: string;
  links: { url: string; text: string }[]; jsonld: any[]; metaKeywords: string[];
};

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i"))?.[1] ?? "";
function meta(html: string, key: string): string {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (new RegExp(`\\b(name|property)\\s*=\\s*["']${key}["']`, "i").test(tag)) return cleanText(attr(tag, "content"));
  }
  return "";
}

export function parsePage(html: string, url: string, kind?: PageKind): Page {
  const base = new URL(url);
  const jsonld: any[] = [];
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const j = JSON.parse(m[1].trim());
      for (const item of Array.isArray(j) ? j : j?.["@graph"] && Array.isArray(j["@graph"]) ? j["@graph"] : [j]) if (item && typeof item === "object") jsonld.push(item);
    } catch { /* broken JSON-LD: ignore */ }
  }
  const clean = stripNoise(html);
  const body = clean.replace(/<(nav|footer|header|aside|form)\b[\s\S]*?<\/\1>/gi, " ");
  const title = cleanText(clean.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").slice(0, 200);
  const headings = [...body.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map((x) => cleanText(x[1])).filter((t) => t.length >= 3 && t.length <= 140);

  // each heading with the text that follows it, up to the next heading
  const sections: { heading: string; text: string }[] = [];
  const parts = body.split(/<h[2-4][^>]*>/i);
  for (const part of parts.slice(1)) {
    const end = part.search(/<\/h[2-4]>/i);
    if (end < 0) continue;
    const heading = cleanText(part.slice(0, end));
    const text = cleanText(part.slice(end)).slice(0, 500);
    if (heading.length >= 3 && heading.length <= 100) sections.push({ heading, text });
  }

  const links: { url: string; text: string }[] = [];
  const seen = new Set<string>();
  for (const m of clean.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = attr(m[1], "href");
    if (!href || /^(#|javascript:|mailto:|tel:|whatsapp:)/i.test(href)) continue;
    let u: URL;
    try { u = new URL(href.replace(/&amp;/g, "&"), base); } catch { continue; }
    if (u.hostname.replace(/^www\./, "") !== base.hostname.replace(/^www\./, "")) continue;
    if (/\.(jpe?g|png|gif|svg|webp|css|js|ico|zip|pdf|mp4|docx?|xlsx?|pptx?)$/i.test(u.pathname)) continue;
    u.hash = "";
    u.search = "";
    const key = u.href.replace(/\/$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({ url: u.href, text: cleanText(m[2]).slice(0, 80) });
  }

  return {
    url, kind: kind ?? pageKind(base.pathname), title,
    description: meta(html, "description") || meta(html, "og:description"),
    siteName: meta(html, "og:site_name"),
    headings, sections, text: cleanText(body).slice(0, 8000), links, jsonld,
    metaKeywords: meta(html, "keywords").split(",").map((k) => k.trim().toLowerCase()).filter((k) => k.length >= 3 && k.length <= 40).slice(0, 15),
  };
}

// ───────────── reading the site ─────────────
export type Crawl = { origin: string; pages: Page[]; errors: string[] };

export async function crawlSite(
  startUrl: string,
  opts: { fetcher?: Fetcher; maxPages?: number; deadlineMs?: number; onPage?: (url: string) => Promise<void> | void } = {},
): Promise<Crawl> {
  const fetcher = opts.fetcher ?? ((u, i) => fetch(u, i));
  const maxPages = Math.min(opts.maxPages ?? MAX_PAGES, 20);
  const stopAt = Date.now() + (opts.deadlineMs ?? 70000);
  const start = safeUrl(startUrl);

  let rules = { allow: [] as string[], disallow: [] as string[] };
  try {
    const r = await fetchText(fetcher, `${start.origin}/robots.txt`, "text/plain");
    if (r && !/html/i.test(r.type)) rules = parseRobots(r.text);
  } catch { /* no robots.txt = allowed */ }
  const allowed = (u: string) => { const x = new URL(u); return robotsAllow(rules, x.pathname + x.search); };

  if (!allowed(start.href)) throw new Error("This website's robots.txt asks automatic readers not to read it, so it can't be analysed. Allow PlinkMindBot in robots.txt, or fill in Offerings by hand.");
  let first;
  try {
    first = await fetchText(fetcher, start.href, "text/html,application/xhtml+xml");
  } catch (e) {
    throw new Error(`Could not open ${start.hostname} (${e instanceof Error ? e.message : e}). Check the address and that the website is online.`);
  }
  if (!first) throw new Error("The website's home page was not found. Check the address.");
  if (first.type && !/html|xml/i.test(first.type)) throw new Error("This address is not a web page.");
  const home = parsePage(first.text, first.finalUrl, "home");
  await opts.onPage?.(home.url);
  const pages: Page[] = [home];
  const errors: string[] = [];
  if (home.text.length < 200 && home.links.length < 3) {
    errors.push("The home page has very little readable text (it may be built entirely with JavaScript).");
  }

  const homeKey = new URL(first.finalUrl).href.replace(/\/$/, "");
  const candidates = home.links
    .filter((l) => l.url.replace(/\/$/, "") !== homeKey)
    .filter((l) => new URL(l.url).pathname.split("/").filter(Boolean).length <= 3)
    .filter((l) => !SKIP.test(new URL(l.url).pathname) && allowed(l.url))
    .map((l) => ({ ...l, kind: pageKind(new URL(l.url).pathname, l.text) }))
    .sort((a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind) || a.url.length - b.url.length);
  // at most three pages of one kind, so one long menu doesn't use up the budget
  const perKind = new Map<string, number>();
  const todo = candidates.filter((c) => {
    const n = perKind.get(c.kind) ?? 0;
    if (n >= (c.kind === "other" ? 2 : 3)) return false;
    perKind.set(c.kind, n + 1);
    return true;
  }).slice(0, maxPages - 1);

  for (let i = 0; i < todo.length && Date.now() < stopAt; i += 3) {
    await Promise.all(todo.slice(i, i + 3).map(async (c) => {
      try {
        await opts.onPage?.(c.url);
        const r = await fetchText(fetcher, c.url, "text/html,application/xhtml+xml");
        if (!r || (r.type && !/html|xml/i.test(r.type))) return;
        const p = parsePage(r.text, r.finalUrl, c.kind);
        if (p.text.length >= 80) pages.push(p);
      } catch (e) {
        errors.push(`${c.url}: ${e instanceof Error ? e.message : e}`);
      }
    }));
  }
  return { origin: start.origin, pages, errors };
}

export async function contentHash(pages: Page[]): Promise<string> {
  const text = [...pages].sort((a, b) => a.url.localeCompare(b.url)).map((p) => `${p.url}\n${p.text}`).join("\n\n");
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ───────────── the profile ─────────────
export type Item = { name: string; description: string };
export type Profile = {
  company_name: string | null; description: string | null; industry: string | null; business_model: string | null;
  products: Item[]; services: Item[];
  cities: string[]; regions: string[];
  ideal_customers: string[]; decision_makers: string[];
  keywords: string[]; problems_solved: string[]; advantages: string[];
  case_studies: { title: string; summary: string; url: string | null }[];
  pricing: { item: string; price: string }[];
  buying_signals: string[]; exclusions: string[];
};

const str = (v: unknown, max: number): string => (typeof v === "string" ? cleanText(v).slice(0, max) : "");
const uniq = (list: string[]) => {
  const seen = new Set<string>();
  return list.filter((x) => { const k = x.toLowerCase(); if (!x || seen.has(k)) return false; seen.add(k); return true; });
};
const strList = (v: unknown, max: number, each: number): string[] =>
  uniq((Array.isArray(v) ? v : []).map((x) => str(x, each)).filter((x) => x.length >= 2)).slice(0, max);
const itemList = (v: unknown, max: number): Item[] => {
  const out: Item[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const name = str(typeof x === "string" ? x : x?.name, 100);
    if (name.length < 2 || out.some((o) => o.name.toLowerCase() === name.toLowerCase())) continue;
    out.push({ name, description: str(typeof x === "string" ? "" : x?.description, 400) });
  }
  return out.slice(0, max);
};
const digits = (s: string) => s.replace(/[^\d]/g, "");

// Cleans whatever the AI (or the rules) produced into the fixed shape, and drops
// anything that isn't backed by the website's own text where that matters:
// a price is only kept when the same number appears on the site.
export function sanitizeProfile(raw: any, crawl: Crawl): Profile {
  const siteText = crawl.pages.map((p) => p.text).join(" ");
  const siteDigits = digits(siteText);
  const pricing: { item: string; price: string }[] = [];
  for (const x of Array.isArray(raw?.pricing) ? raw.pricing : []) {
    const item = str(x?.item, 120);
    const price = str(x?.price, 60);
    const d = digits(price);
    if (!item || d.length < 2 || !siteDigits.includes(d)) continue;
    pricing.push({ item, price });
  }
  const pageUrls = new Set(crawl.pages.map((p) => p.url));
  const cases: { title: string; summary: string; url: string | null }[] = [];
  for (const x of Array.isArray(raw?.case_studies) ? raw.case_studies : []) {
    const title = str(x?.title, 140);
    if (title.length < 3) continue;
    const url = typeof x?.url === "string" && pageUrls.has(x.url) ? x.url : null;
    cases.push({ title, summary: str(x?.summary, 400), url });
  }
  return {
    company_name: str(raw?.company_name, 100) || null,
    description: str(raw?.description, 700) || null,
    industry: str(raw?.industry, 80) || null,
    business_model: str(raw?.business_model, 120) || null,
    products: itemList(raw?.products, 12),
    services: itemList(raw?.services, 12),
    cities: strList(raw?.cities, 10, 60),
    regions: strList(raw?.regions, 10, 60),
    ideal_customers: strList(raw?.ideal_customers, 10, 60),
    decision_makers: strList(raw?.decision_makers, 10, 60),
    keywords: strList(raw?.keywords, 20, 50).map((k) => k.toLowerCase()),
    problems_solved: strList(raw?.problems_solved, 8, 200),
    advantages: strList(raw?.advantages, 8, 200),
    case_studies: cases.slice(0, 8),
    pricing: pricing.slice(0, 12),
    buying_signals: strList(raw?.buying_signals, 8, 160),
    exclusions: strList(raw?.exclusions, 8, 120),
  };
}

// kinds of organisation that can be buyers; used by the rule-based reading to spot who a site talks to
const ORG_TYPES = [
  "schools", "colleges", "universities", "coaching institutes", "training centres", "hospitals", "clinics", "medical colleges",
  "real estate developers", "builders", "architects", "interior designers", "construction companies", "contractors",
  "hotels", "resorts", "restaurants", "museums", "malls", "showrooms", "retailers", "event organisers", "event management companies",
  "manufacturers", "factories", "startups", "enterprises", "small businesses", "agencies", "advertising agencies", "brands",
  "government departments", "municipalities", "ngos", "farmers", "mining companies", "logistics companies", "banks", "insurers",
  "law firms", "accounting firms", "e-commerce companies", "software companies", "travel agencies",
];
const NAV_HEADING = /^(home|about( us)?|contact( us)?|get in touch|our (team|clients|partners|story|mission|vision|values)|testimonials?|faqs?|blog|news|follow us|quick links|subscribe|newsletter|why (choose )?us|how it works|menu|related|share|leave a reply|comments?)$/i;
const PRICE = /(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|lakh|lakhs|crore|cr|m|million))?(?:\s?(?:\/|per)\s?[a-z]+)?/gi;

function jsonldOrg(pages: Page[]): any | null {
  for (const p of pages) {
    for (const j of p.jsonld) {
      const t = [j["@type"]].flat().join(" ");
      if (/Organization|LocalBusiness|Corporation|Store|ProfessionalService|EducationalOrganization|MedicalBusiness/i.test(t)) return j;
    }
  }
  return null;
}

// The reading used when no AI model is connected: titles, headings, descriptions
// and structured data only. Honest but basic; nothing is guessed.
export function rulesProfile(crawl: Crawl): Profile {
  const home = crawl.pages[0];
  const org = jsonldOrg(crawl.pages);
  const titleParts = home.title.split(/\s[|\-–—:·]\s/).map((s) => s.trim()).filter(Boolean);
  const host = new URL(crawl.origin).hostname.replace(/^www\./, "").split(".")[0];
  // the part of the title that looks most like the site's name
  const fromTitle = titleParts.find((p) => p.toLowerCase().replace(/[^a-z0-9]/g, "").includes(host.replace(/[^a-z0-9]/g, ""))) ?? (titleParts.length > 1 ? titleParts[titleParts.length - 1] : titleParts[0]);
  const company = str(org?.name, 100) || home.siteName || fromTitle || host;

  const about = crawl.pages.find((p) => p.kind === "about");
  const description = str(org?.description, 700) || home.description || about?.description ||
    (about ?? home).sections.map((s) => s.text).find((t) => t.length >= 80) || "";

  const items = (kinds: PageKind[]): Item[] => {
    const out: Item[] = [];
    for (const p of crawl.pages.filter((x) => kinds.includes(x.kind))) {
      for (const s of p.sections) {
        if (NAV_HEADING.test(s.heading) || s.heading.split(" ").length > 9 || /[?!]$/.test(s.heading)) continue;
        if (s.text.length < 40) continue; // a heading with nothing under it is a menu, not an offering
        out.push({ name: s.heading, description: s.text.slice(0, 300) });
      }
    }
    return out;
  };
  let services = items(["services"]);
  const products = items(["products"]);
  // a one-page site: the home page's own sections under a "services"-like part
  if (!services.length && !products.length) services = items(["home"]).filter((s) => !/\b(contact|about|testimonial|client|partner|team|blog)\b/i.test(s.name)).slice(0, 6);

  const all = crawl.pages.map((p) => `${p.title} ${p.headings.join(" ")} ${p.text}`).join(" ").toLowerCase();
  const customers = ORG_TYPES
    .map((t) => ({ t, n: all.split(t).length - 1 + (all.split(t.replace(/s$/, "") + " ").length - 1) * 0.5 }))
    .filter((x) => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, 6).map((x) => x.t.charAt(0).toUpperCase() + x.t.slice(1));

  const addr = org?.address && typeof org.address === "object" ? [org.address].flat()[0] : null;
  const area = [org?.areaServed].flat().map((a: any) => (typeof a === "string" ? a : a?.name)).filter(Boolean);
  const cities = uniq([str(addr?.addressLocality, 60), ...area.filter((a: string) => !/^(india|usa|uk|worldwide|global)$/i.test(a)).map((a: string) => str(a, 60))].filter(Boolean));
  const regions = uniq([str(addr?.addressRegion, 60), str(typeof addr?.addressCountry === "string" ? addr.addressCountry : addr?.addressCountry?.name, 60)].filter(Boolean));

  const pricing: { item: string; price: string }[] = [];
  for (const p of crawl.pages.filter((x) => x.kind === "pricing")) {
    for (const s of p.sections) {
      const m = `${s.heading} ${s.text}`.match(PRICE);
      if (m) pricing.push({ item: s.heading, price: m[0] });
    }
  }
  const caseStudies = crawl.pages.filter((p) => p.kind === "cases")
    .flatMap((p) => p.sections.filter((s) => !NAV_HEADING.test(s.heading) && s.text.length >= 60).slice(0, 4).map((s) => ({ title: s.heading, summary: s.text.slice(0, 300), url: p.url })));

  const keywords = uniq([...crawl.pages.flatMap((p) => p.metaKeywords), ...[...services, ...products].map((i) => i.name.toLowerCase())]);

  return sanitizeProfile({
    company_name: company, description, industry: null, business_model: null,
    products, services, cities, regions, ideal_customers: customers, decision_makers: [],
    keywords, problems_solved: [], advantages: [], case_studies: caseStudies, pricing,
    buying_signals: [], exclusions: [],
  }, crawl);
}

// ───────────── AI reading ─────────────
export function siteDigest(crawl: Crawl, maxChars = 14000): string {
  const per = Math.max(700, Math.floor(maxChars / crawl.pages.length) - 200);
  return crawl.pages.map((p) =>
    `### PAGE ${p.url} (${p.kind})\nTitle: ${p.title}\n${p.description ? `Description: ${p.description}\n` : ""}Headings: ${p.headings.slice(0, 14).join(" | ")}\nText: ${p.text.slice(0, per)}`
  ).join("\n\n").slice(0, maxChars);
}

const AI_SHAPE = `{
  "company_name": string|null,
  "description": string|null,            // 1-3 sentences: what the company does
  "industry": string|null,
  "business_model": string|null,         // e.g. "B2B services", "B2B SaaS", "B2C retail"
  "products": [{"name": string, "description": string}],
  "services": [{"name": string, "description": string}],
  "cities": [string],                    // cities the site says it is based in or serves
  "regions": [string],                   // states / countries it says it serves
  "ideal_customers": [string],           // KINDS OF ORGANISATION that buy this, plural, 1-3 words each, e.g. "private schools", "real estate developers"
  "decision_makers": [string],           // job titles of the people who would buy, e.g. "Principal", "Marketing Head"
  "keywords": [string],                  // short phrases a buyer would write when looking for this
  "problems_solved": [string],
  "advantages": [string],
  "case_studies": [{"title": string, "summary": string, "url": string|null}],
  "pricing": [{"item": string, "price": string}],
  "buying_signals": [string],            // events that suggest an organisation needs this now
  "exclusions": [string]                 // who is clearly NOT a customer
}`;

export async function aiProfile(ai: AIConfig, crawl: Crawl, timeoutMs = 60000): Promise<Profile> {
  const out = await aiChat(ai, [
    {
      role: "system",
      content:
        "You read the text of a company's own website and describe the company as JSON. " +
        "Use ONLY what the text says or clearly implies. If something is not on the website, give null or an empty list. " +
        "Never invent prices, client names, numbers, awards, guarantees or locations. Copy prices exactly as written. " +
        "ideal_customers, decision_makers and buying_signals may be reasoned from what the company sells, but must stay plausible and specific. " +
        "Answer with one JSON object and nothing else, in this shape:\n" + AI_SHAPE,
    },
    { role: "user", content: siteDigest(crawl) },
  ], { json: true, maxTokens: 2200, timeoutMs });
  const parsed = parseJsonLoose(out);
  if (!parsed || typeof parsed !== "object") throw new Error("The AI model did not answer with JSON");
  const p = sanitizeProfile(parsed, crawl);
  if (!p.description && !p.products.length && !p.services.length) throw new Error("The AI model's answer was empty");
  return p;
}

// ───────────── from profile to work ─────────────
// kinds of organisation OpenStreetMap can list (the free search). Keep in step with
// OSM_WORDS in src/finder/setupPlan.js and OSM_KINDS in finder/prospects.ts.
const OSM_WORDS = [
  /\b(schools?|cbse|icse|k-?12|pre-?school|play ?school|kindergarten)\b/i,
  /\b(colleges?|univer[cs]it(y|ies)|institutes?|polytechnic|engineering|medical college|nursing)\b/i,
  /\b(coaching|tuition|training (centre|center)s?|academ(y|ies)|skill)\b/i,
  /\b(hospitals?|multi-?speciality|healthcare|medical)\b/i,
  /\b(clinics?|diagnostic|dental|dentists?|doctors?|physiotherapy|nursing homes?)\b/i,
  /\b(construction|contractors?|civil engineering|infrastructure)\b/i,
  /\b(real ?estate|builders?|developers?|property|properties|realtors?|estate agents?)\b/i,
  /\b(architects?|interiors?|interior designers?)\b/i,
  /\b(hotels?|resorts?|hospitality)\b/i,
  /\b(museums?|galler(y|ies)|attractions?|science (centre|center)s?|planetarium)\b/i,
  /\b(malls?|showrooms?|retail|car dealers?)\b/i,
  /\b(events?|exhibitions?|convention|banquet|venues?)\b/i,
  /\b(manufactur\w*|industr(y|ies|ial)|factor(y|ies))\b/i,
  /\b(government|govt|municipal|department|ministry|district office)\b/i,
  /\b(ngos?|non-?profits?|foundations?|charit(y|ies)|trusts?)\b/i,
];
export const onOpenStreetMap = (phrase: string) => OSM_WORDS.some((re) => re.test(phrase));

export type Plan = {
  offerings: { name: string; category: string | null; description: string | null; target_customers: string | null; keywords: string | null; link: string | null; active: boolean }[];
  searches: { provider: string; query: string; city: string; max_results: number; every_days: number; auto_email: boolean; active: boolean; auto: boolean }[];
  skipped_customers: string[];   // customer kinds the free search can't list
  needs_cities: boolean;         // always false now: kept so older callers still read it
  market: { scope: "local" | "country"; country: string | null };   // where the website says the company sells
};

// a country named on the website (in its address or "areas served")
const COUNTRY_NAMES = /^(india|united states( of america)?|usa|united kingdom|uk|canada|australia|united arab emirates|uae|saudi arabia|singapore|south africa|germany|france|nepal|bangladesh|sri lanka|qatar|oman|kuwait|bahrain)$/i;

// What to set up from the profile. Only fills gaps: an organisation that already
// has offerings or searches keeps exactly what it has.
//
// Discovery no longer depends on a city. The buying-intent searches (tenders, RFPs,
// "looking for…") are built from the offerings alone and start as soon as offerings
// exist. Cities only add the optional organisation lists (OpenStreetMap), so a website
// that names no city is not a reason to wait.
export function planFromProfile(p: Profile, existing: { offerings: number; searches: number; cities: string[] }, siteUrl: string): Plan {
  const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3));
  const offerings = existing.offerings > 0 ? [] : [...p.services, ...p.products].slice(0, 8).map((it) => {
    const w = words(`${it.name} ${it.description}`);
    const own = p.keywords.filter((k) => [...words(k)].some((x) => w.has(x))).slice(0, 3);
    return {
      name: it.name.slice(0, 100),
      category: p.industry,
      description: it.description || null,
      target_customers: p.ideal_customers.slice(0, 6).join(", ") || null,
      keywords: uniq([it.name.toLowerCase().replace(/[(),]/g, " ").replace(/\s+/g, " ").trim(), ...own]).slice(0, 4).join(", ") || null,
      link: siteUrl,
      active: true,
    };
  });

  const cities = uniq([...existing.cities, ...p.cities]).slice(0, 4);
  const listable = p.ideal_customers.filter(onOpenStreetMap).slice(0, 3);
  const searches: Plan["searches"] = [];
  if (existing.searches === 0) {
    for (const query of listable) {
      for (const city of cities) {
        searches.push({ provider: "osm", query, city, max_results: 20, every_days: 7, auto_email: true, active: true, auto: true });
      }
    }
  }
  return {
    offerings,
    searches: searches.slice(0, 12),
    skipped_customers: p.ideal_customers.filter((c) => !onOpenStreetMap(c)),
    needs_cities: false,
    market: { scope: cities.length ? "local" : "country", country: p.regions.find((r) => COUNTRY_NAMES.test(r.trim())) ?? null },
  };
}

export function icpSummary(p: Profile): string | null {
  if (!p.ideal_customers.length) return null;
  const where = [...p.cities, ...p.regions].slice(0, 4).join(", ");
  const who = p.decision_makers.slice(0, 3).join(", ");
  return `${p.ideal_customers.slice(0, 5).join(", ")}${where ? ` in ${where}` : ""}${who ? ` — usually bought by: ${who}` : ""}.`;
}
