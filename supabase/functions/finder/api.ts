// API sources: call any platform's JSON API with your API key and turn its results into opportunities.
// You only give the address and the key; the list and the fields (title, link, description, date) are
// found automatically, or you can name them yourself.
// deno-lint-ignore-file no-explicit-any
import { cleanText, type FoundItem, readCapped } from "./feeds.ts";

export type ApiConfig = {
  method?: "GET" | "POST";
  auth?: "none" | "header" | "bearer" | "query"; // where the key goes
  auth_name?: string;                             // header name or query parameter name
  body?: string;                                  // JSON body for POST; {query} is replaced
  items_path?: string;                            // e.g. "articles" or "result.projects"
  // field names; "A|B" means "A, or B when A is empty"
  map?: { title?: string; url?: string; summary?: string; date?: string; budget?: string; id?: string; email?: string; phone?: string; name?: string; company?: string };
  url_template?: string;                          // e.g. "https://site.com/p/{seo_url}" when items have no link
  has_key?: boolean;
  every_hours?: number;                           // check at most this often (keeps free API plans within limits)
  trust_all?: boolean;                            // every result is a real enquiry: skip matching, always add it
};

// "a.b.0.c" → value; "A|B" → A, or B when A is empty
export function getPath(obj: any, path?: string): any {
  if (!path) return undefined;
  for (const alt of path.split("|")) {
    const v = alt.trim().split(".").reduce((o: any, k) => (o == null ? undefined : o[k]), obj);
    if (v != null && v !== "") return v;
  }
  return undefined;
}

// Date tokens in an API address (and POST body), for platforms that only answer for a date range:
//   {from_ist} / {to_ist}   last 2 days, India time, DD-Mon-YYYYHH:MM:SS   (IndiaMART)
//   {from_ymd} / {to_ymd}   yesterday / today, India time, YYYY-MM-DD      (TradeIndia)
//   {from_us}  / {to_us}    30 days ago / today, MM/DD/YYYY                (SAM.gov)
//   {since_iso}             7 days ago, YYYY-MM-DDTHH:MM:SS (UTC)          (UK Find a Tender)
export function fillTimeWindow(url: string, now = Date.now()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const ist = (ts: number) => new Date(ts + 330 * 60000);
  const fmt = (ts: number) => {
    const d = ist(ts);
    const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
    return `${p(d.getUTCDate())}-${mon}-${d.getUTCFullYear()}${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
  };
  const ymd = (ts: number) => ist(ts).toISOString().slice(0, 10);
  const us = (ts: number) => { const d = new Date(ts); return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())}/${d.getUTCFullYear()}`; };
  const DAY = 86400000;
  return url
    .replace(/\{from_ist\}/g, encodeURIComponent(fmt(now - 2 * DAY))).replace(/\{to_ist\}/g, encodeURIComponent(fmt(now)))
    .replace(/\{from_ymd\}/g, ymd(now - DAY)).replace(/\{to_ymd\}/g, ymd(now))
    .replace(/\{from_us\}/g, encodeURIComponent(us(now - 30 * DAY))).replace(/\{to_us\}/g, encodeURIComponent(us(now)))
    .replace(/\{since_iso\}/g, encodeURIComponent(new Date(now - 7 * DAY).toISOString().slice(0, 19)));
}

// the biggest list of objects anywhere in the response = the results
export function findItemsPath(obj: any): string {
  let best = { path: "", size: 0 };
  const walk = (v: any, path: string, depth: number) => {
    if (depth > 5 || v == null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      if (v.length > best.size && v.some((x) => x && typeof x === "object" && !Array.isArray(x))) best = { path, size: v.length };
      return;
    }
    for (const [k, child] of Object.entries(v)) walk(child, path ? `${path}.${k}` : k, depth + 1);
  };
  walk(obj, "", 0);
  return best.path;
}

const CANDIDATES = {
  title: ["title", "name", "headline", "subject", "project_title", "tender_title", "job_title", "heading"],
  url: ["url", "link", "href", "web_url", "html_url", "permalink", "project_url", "tender_url", "apply_url", "source_url"],
  summary: ["description", "summary", "snippet", "content", "body", "preview_description", "details", "excerpt", "text"],
  date: ["published_at", "publishedAt", "pubDate", "date", "created_at", "createdAt", "posted_at", "time_submitted", "publish_date", "start_date"],
  budget: ["budget", "value", "amount", "estimated_value", "tender_value", "price"],
  id: ["id", "unique_query_id", "query_id", "uuid", "_id", "project_id", "tender_id", "lead_id"],
  email: ["email", "sender_email", "contact_email", "buyer_email"],
  phone: ["phone", "mobile", "sender_mobile", "contact_phone", "contact_number", "buyer_mobile"],
  name: ["sender_name", "contact_name", "buyer_name", "contact_person"],
  company: ["company", "sender_company", "company_name", "organisation", "organization", "org_name"],
};

// guess which fields mean title / link / description / date from the first items
export function detectMap(items: any[]): Record<keyof typeof CANDIDATES, string> {
  const sample = items.slice(0, 5);
  const keys = new Set<string>();
  for (const it of sample) for (const k of Object.keys(it ?? {})) keys.add(k);
  const pick = (names: string[], test?: (v: any) => boolean) => {
    for (const n of names) {
      const hit = [...keys].find((k) => k.toLowerCase() === n.toLowerCase());
      if (hit && (!test || sample.some((it) => test(it?.[hit])))) return hit;
    }
    return "";
  };
  return {
    title: pick(CANDIDATES.title, (v) => typeof v === "string"),
    url: pick(CANDIDATES.url, (v) => typeof v === "string" && /^https?:\/\//.test(v)),
    summary: pick(CANDIDATES.summary, (v) => typeof v === "string"),
    date: pick(CANDIDATES.date),
    budget: pick(CANDIDATES.budget),
    id: pick(CANDIDATES.id, (v) => v != null && v !== ""),
    email: pick(CANDIDATES.email, (v) => typeof v === "string" && v.includes("@")),
    phone: pick(CANDIDATES.phone, (v) => v != null && /\d{6}/.test(String(v))),
    name: pick(CANDIDATES.name, (v) => typeof v === "string"),
    company: pick(CANDIDATES.company, (v) => typeof v === "string"),
  };
}

function toIso(v: any): string | null {
  if (v == null || v === "") return null;
  let str = String(v).trim();
  // "2026-11-03 10:12:44" with no time zone → India time (Indian platforms send local time)
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(str)) str = `${str.replace(" ", "T")}+05:30`;
  const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(str);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

const fillTemplate = (tpl: string, item: any) =>
  tpl.replace(/\{([\w.-]+)\}/g, (_, p) => encodeURIComponent(String(getPath(item, p) ?? "")).replace(/%2F/gi, "/"));

// blocks requests to the server's own network (only public https APIs are allowed)
function assertPublicHttps(u: URL) {
  if (u.protocol !== "https:") throw new Error("The API address must start with https://");
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(h) || h === "[::1]") {
    throw new Error("Only public internet APIs can be used");
  }
}

export async function fetchApi(endpoint: string, cfg: ApiConfig, secret: string | null, query: string) {
  const filled = fillTimeWindow(endpoint).replace(/\{query\}/g, encodeURIComponent(query ?? ""));
  const u = new URL(filled);
  assertPublicHttps(u);
  const headers: Record<string, string> = { Accept: "application/json", "User-Agent": "PlinkMindBot/1.0 (+https://plinkmind.world)" };
  if (cfg.auth && cfg.auth !== "none") {
    if (!secret) throw new Error("Add the API key for this source");
    if (cfg.auth === "bearer") headers.Authorization = `Bearer ${secret}`;
    if (cfg.auth === "header") headers[cfg.auth_name?.trim() || "X-API-Key"] = secret;
    if (cfg.auth === "query") u.searchParams.set(cfg.auth_name?.trim() || "api_key", secret);
  }
  const method = cfg.method === "POST" ? "POST" : "GET";
  let body: string | undefined;
  if (method === "POST") {
    headers["Content-Type"] = "application/json";
    body = (cfg.body?.trim() || "{}").replace(/\{query\}/g, JSON.stringify(query ?? "").slice(1, -1));
    try { JSON.parse(body); } catch { throw new Error("The POST body is not valid JSON"); }
  }

  const res = await fetch(u, { method, headers, body, signal: AbortSignal.timeout(25000) });
  const { text, cut } = await readCapped(res, 3_000_000);
  if (cut) throw new Error("The API answered with more than 3 MB; ask it for fewer results (a page size or date filter)");
  if (!res.ok) {
    // never echo the key back
    const msg = text.replace(secret ?? "\u0000", "•••").slice(0, 200);
    throw new Error(`API answered ${res.status}${res.status === 401 || res.status === 403 ? " (check the API key)" : ""}: ${msg}`);
  }
  if (text.length > 5_000_000) throw new Error("API response is too large");
  let data: any;
  try { data = JSON.parse(text); } catch { throw new Error("The API did not return JSON"); }

  const itemsPath = cfg.items_path?.trim() || findItemsPath(data);
  const list = itemsPath ? getPath(data, itemsPath) : Array.isArray(data) ? data : null;
  if (!Array.isArray(list)) throw new Error(itemsPath ? `No list found at "${itemsPath}"` : "Could not find a list of results in the response");

  const auto = detectMap(list);
  const pick = (k: keyof typeof auto) => (cfg.map as any)?.[k]?.trim() || auto[k];
  const map = {
    title: pick("title"), url: pick("url"), summary: pick("summary"), date: pick("date"), budget: pick("budget"),
    id: pick("id"), email: pick("email"), phone: pick("phone"), name: pick("name"), company: pick("company"),
  };
  if (!map.title) throw new Error("Could not tell which field is the title — set it under Advanced");

  const items: FoundItem[] = [];
  for (const it of list.slice(0, 100)) {
    const title = cleanText(getPath(it, map.title));
    if (!title) continue;
    let url = map.url ? String(getPath(it, map.url) ?? "") : "";
    if (!url && cfg.url_template) url = fillTemplate(cfg.url_template, it);
    const idVal = map.id ? getPath(it, map.id) : null;
    if (!/^https?:\/\//.test(url)) url = `${u.origin}/#${encodeURIComponent(String(idVal ?? title).slice(0, 80))}`;
    const budgetVal = map.budget ? getPath(it, map.budget) : null;
    const str = (k: string) => (k ? cleanText(String(getPath(it, k) ?? "")) : "");
    const email = str(map.email).toLowerCase();
    const phone = str(map.phone).replace(/[^\d+]/g, "");
    const from = [str(map.name), str(map.company)].filter(Boolean).join(", ");
    items.push({
      url,
      title,
      summary: [cleanText(map.summary ? getPath(it, map.summary) : ""), from && `From: ${from}`].filter(Boolean).join(" · ").slice(0, 1500),
      contact_email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
      contact_phone: phone.length >= 10 ? phone : null,
      published_at: map.date ? toIso(getPath(it, map.date)) : null,
      budget: budgetVal == null || typeof budgetVal === "object" ? null : String(budgetVal).slice(0, 60),
    });
  }
  return { items, detected: { items_path: itemsPath, map, total: list.length } };
}
