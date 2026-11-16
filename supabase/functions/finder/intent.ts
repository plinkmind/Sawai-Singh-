// Buyer-intent discovery: looks for people and organisations that are asking to
// buy right now (tenders, RFPs, requests for quotation, "looking for a vendor"),
// instead of listing every organisation of a kind.
//
//   • the searches are built from the offerings alone: no city is needed
//   • the target market (local / one country / worldwide) only narrows them
//   • with a Serper key, the same searches also run on the open web (one key, optional)
//
// Pure functions except serperSearch, so they can be tested.
// deno-lint-ignore-file no-explicit-any
import type { FoundItem } from "./feeds.ts";

export type Market = { scope: "local" | "country" | "worldwide"; country: string | null; cities: string[] };

// country → Bing market code and Google country code
const COUNTRIES: Record<string, { mkt: string; gl: string }> = {
  india: { mkt: "en-IN", gl: "in" },
  "united states": { mkt: "en-US", gl: "us" },
  "united kingdom": { mkt: "en-GB", gl: "gb" },
  canada: { mkt: "en-CA", gl: "ca" },
  australia: { mkt: "en-AU", gl: "au" },
  "united arab emirates": { mkt: "en-AE", gl: "ae" },
  "saudi arabia": { mkt: "en-XA", gl: "sa" },
  singapore: { mkt: "en-SG", gl: "sg" },
  "south africa": { mkt: "en-ZA", gl: "za" },
  germany: { mkt: "de-DE", gl: "de" },
  france: { mkt: "fr-FR", gl: "fr" },
};
const ALIASES: Record<string, string> = {
  usa: "united states", us: "united states", "u.s.": "united states", america: "united states",
  uk: "united kingdom", "u.k.": "united kingdom", britain: "united kingdom", england: "united kingdom",
  uae: "united arab emirates", dubai: "united arab emirates", ksa: "saudi arabia", bharat: "india",
};
const countryKey = (c: string | null) => {
  const k = String(c ?? "").trim().toLowerCase();
  return ALIASES[k] ?? k;
};
export const bingMarket = (m: Market) => (m.scope === "worldwide" ? "en-WW" : COUNTRIES[countryKey(m.country)]?.mkt ?? "en-WW");
export const googleCountry = (m: Market) => (m.scope === "worldwide" ? null : COUNTRIES[countryKey(m.country)]?.gl ?? null);

const list = (v: unknown) => String(v ?? "").split(/,|;|\n/).map((x) => x.trim()).filter(Boolean);

/** Where the business sells, from its settings. Nothing set → the whole country (India unless told otherwise). */
export function marketOf(settings: any): Market {
  const cities = list(settings?.target_cities).slice(0, 8);
  const raw = String(settings?.target_market ?? "").toLowerCase();
  const scope = raw === "local" || raw === "country" || raw === "worldwide" ? raw : cities.length ? "local" : "country";
  const country = scope === "worldwide" ? null : String(settings?.target_country ?? "").trim() || "India";
  return { scope, country, cities: scope === "local" ? cities : [] };
}

/** One short label for the market, used in source names and the settings page. */
export const marketLabel = (m: Market) =>
  m.scope === "worldwide" ? "Worldwide" : m.scope === "local" && m.cities.length ? m.cities.slice(0, 3).join(", ") : m.country ?? "India";

/** The words a buyer would use for this offering: its own keywords, else its name. */
export function searchTerms(o: any, max = 3): string[] {
  const own = list(o?.keywords).map((k) => k.toLowerCase()).filter((k) => k.length >= 3);
  const name = String(o?.name ?? "").split("(")[0].replace(/[^\p{L}\p{N}&/+ -]+/gu, " ").replace(/\s+/g, " ").trim().toLowerCase();
  const out: string[] = [];
  for (const t of [...own, name]) if (t.length >= 3 && !out.includes(t)) out.push(t);
  return out.slice(0, max);
}

const NEWS_INTENT = '(tender OR RFP OR "request for quotation" OR requirement OR "looking for")';

/**
 * The buying-intent searches for one offering.
 *   news → public news / tender notices (Bing News feed, free)
 *   web  → the open web (needs the optional Serper key)
 */
export function intentQueries(o: any, m: Market): { news: string[]; web: string[] } {
  const terms = searchTerms(o);
  // a local market is still searched country-wide for tenders: buyers rarely name the seller's city
  const place = m.scope === "worldwide" ? "" : ` ${m.country ?? ""}`.trimEnd();
  const news = terms.map((t) => `"${t}" ${NEWS_INTENT}${place}`);
  const web: string[] = [];
  for (const t of terms.slice(0, 2)) {
    web.push(`"${t}" tender OR RFP OR "request for proposal" OR "request for quotation"${place}`);
    web.push(`"looking for" OR "need a" OR "seeking" "${t}" company OR vendor OR agency OR supplier${place}`);
  }
  return { news, web: web.slice(0, 3) };
}

// what kind of buying signal a text carries, strongest first
const SIGNALS: [string, RegExp][] = [
  ["tender", /\b(e-?tenders?|tenders?|bids?|nit|gem bid|procurement|invitation to bid|empanelment)\b/i],
  ["rfp", /\b(rfp|rfq|eoi|request for (proposals?|quotations?|quotes?)|expression of interest|quotations? (are )?invited|invites? (proposals|quotations|bids))\b/i],
  ["request", /\b(looking for|we need|need an?|seeking|wanted|required|requirement|looking to hire|hiring an?|recommend an?|any recommendations|who can (build|make|supply|provide)|vendors? (needed|required))\b/i],
];
/** "tender" | "rfp" | "request" | null — is someone asking to buy? */
export function intentOf(text: string): string | null {
  const t = String(text ?? "");
  for (const [name, re] of SIGNALS) if (re.test(t)) return name;
  return null;
}

// ───────────── the open web (Serper.dev → Google results) ─────────────
// One key covers these searches and the map searches in Organisation searches.
export async function serperSearch(key: string, q: string, gl: string | null): Promise<FoundItem[]> {
  const res = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: { "X-API-KEY": key, "content-type": "application/json" },
    // tbs qdr:m = pages from the last month only, so finished tenders don't come back
    // 10 results = one Serper credit per search
    body: JSON.stringify({ q, num: 10, tbs: "qdr:m", hl: "en", ...(gl ? { gl } : {}) }),
    signal: AbortSignal.timeout(20000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Web search (Serper) answered ${res.status}: ${String(j?.message ?? "no details").slice(0, 160)}${res.status === 401 || res.status === 403 ? " — check the Serper API key" : ""}`);
  return (j.organic ?? [])
    .filter((r: any) => /^https?:\/\//.test(String(r?.link ?? "")) && r?.title)
    .map((r: any) => ({
      url: String(r.link),
      title: String(r.title).slice(0, 300),
      summary: String(r.snippet ?? "").slice(0, 1200),
      published_at: null, // Google gives "3 days ago"-style text; the search itself is limited to the last month
    }));
}
