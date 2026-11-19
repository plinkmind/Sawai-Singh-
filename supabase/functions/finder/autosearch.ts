// Organisation searches built from the offerings, by themselves (like the automatic Discovery sources).
//
//   offering "VR lab"  · who buys it "schools, museums"  · market "Canada, country-wide"
//     → YellowPages.ca · schools · Toronto,  Canada411 · museums · Montreal,  …
//
// Run on every Opportunity Finder run, so new offerings, a new market or a new key are picked up
// within the hour. Only searches marked `auto` are touched; the ones you add yourself stay as they are.
// A search you switched off stays off, and one that already ran keeps its schedule (no extra credits).
import { DIRECTORIES } from "./directories.ts";
import type { Market } from "./intent.ts";
import { osmKindsFor } from "./prospects.ts";

export type AutoSearch = {
  provider: "osm" | "serper" | "google" | "directory" | "apollo";
  query: string | null; city: string | null; country: string; directory: string | null;
  titles: string | null; keywords: string | null;
  offering_id: string; max_results: number; every_days: number;
  auto: true; auto_email: boolean; active: true;
};

// who buys it, when an offering doesn't say: by category (India) and in general (other countries)
const IDEAS_IN: Record<string, string[]> = {
  education: ["CBSE schools", "international schools", "engineering colleges"],
  health: ["multispeciality hospitals", "medical colleges", "clinics"],
  real: ["real estate developers", "builders", "architects"],
  drone: ["mining companies", "solar power plants", "construction companies"],
  defence: ["defence training institutes", "police training academies"],
  vr: ["event management companies", "museums", "shopping malls"],
};
const IDEAS: Record<string, string[]> = {
  education: ["private schools", "universities", "training centers"],
  health: ["hospitals", "medical clinics", "rehabilitation centers"],
  real: ["real estate developers", "home builders", "architects"],
  drone: ["mining companies", "solar companies", "construction companies"],
  defence: ["security training academies", "police training centers"],
  vr: ["event companies", "museums", "marketing agencies"],
};
const ideas = (o: { category?: string | null; name?: string | null }, india: boolean) => {
  const c = String(o.category || o.name || "").toLowerCase();
  const table = india ? IDEAS_IN : IDEAS;
  // no guess for a category we don't know: "Who buys it" in the Business profile decides
  const key = Object.keys(table).find((k) => c.includes(k));
  return key ? table[key] : [];
};

export const customersFor = (o: { target_customers?: string | null; category?: string | null; name?: string | null }, india: boolean) => {
  const own = String(o.target_customers ?? "").split(/,|;|\n|\band\b|\//i).map((s) => s.trim().replace(/\.$/, "")).filter((s) => s.length >= 3 && s.length <= 60);
  return (own.length ? own : ideas(o, india)).slice(0, 3);
};

// the main business cities, for a country-wide market
const CITIES: Record<string, string[]> = {
  india: ["Delhi", "Mumbai", "Bengaluru"],
  "united states": ["New York", "Los Angeles", "Chicago"],
  canada: ["Toronto", "Vancouver", "Montreal"],
  germany: ["Berlin", "Munich", "Hamburg"],
  "united kingdom": ["London", "Manchester", "Birmingham"],
  australia: ["Sydney", "Melbourne", "Brisbane"],
  "united arab emirates": ["Dubai", "Abu Dhabi", "Sharjah"],
  "saudi arabia": ["Riyadh", "Jeddah", "Dammam"],
  singapore: ["Singapore"],
  "new zealand": ["Auckland", "Wellington", "Christchurch"],
  ireland: ["Dublin", "Cork", "Galway"],
  "south africa": ["Johannesburg", "Cape Town", "Durban"],
};
const ALIAS: Record<string, string> = { usa: "united states", us: "united states", america: "united states", uk: "united kingdom", "great britain": "united kingdom", england: "united kingdom", uae: "united arab emirates", emirates: "united arab emirates", deutschland: "germany", ksa: "saudi arabia" };
const GL: Record<string, string> = {
  india: "in", "united states": "us", canada: "ca", germany: "de", "united kingdom": "uk", australia: "au",
  "united arab emirates": "ae", "saudi arabia": "sa", singapore: "sg", "new zealand": "nz", ireland: "ie", "south africa": "za",
};
export const countryKey = (c: string | null | undefined) => { const k = String(c ?? "").trim().toLowerCase(); return ALIAS[k] ?? k; };

// business-to-business kinds go to the B2B directory where a country has one (wlw.de in Germany)
const B2B = /\b(manufactur\w*|suppliers?|wholesal\w*|distributors?|factor(y|ies)|industr\w*|companies|firms?|contractors?)\b/i;

/** The directories for a country, best first for this kind of customer. */
export function directoriesFor(country: string, kind: string) {
  const name = countryKey(country);
  const list = DIRECTORIES.filter((d) => d.country.toLowerCase() === name);
  return B2B.test(kind) ? [...list].sort((a, b) => Number(/b2b|wer liefert/i.test(b.name)) - Number(/b2b|wer liefert/i.test(a.name))) : list;
}

// paid searches (directories and maps through Serper/Google) are capped so the free Serper plan lasts:
// 9 searches × ~25 Serper requests, every 2 weeks ≈ 500 requests a month
const LIMIT = { lists: 24, paid: 9, perOffering: 3, cities: 3 };
const PAID = new Set(["directory", "serper", "google"]);

export function wantedSearches(
  offerings: { id: string; name?: string | null; category?: string | null; target_customers?: string | null; keywords?: string | null }[],
  market: Market,
  o: { serper: boolean; google: boolean; apollo: boolean; decisionMakers?: string[]; autoEmail?: boolean },
): { searches: AutoSearch[]; note: string | null } {
  if (market.scope === "worldwide") return { searches: [], note: "Organisation lists need a country or cities. With a worldwide market only the buying-intent sources run." };
  const country = countryKey(market.country || "india");
  const india = country === "india";
  const gl = GL[country] ?? "";
  const cities = (market.scope === "local" && market.cities.length ? market.cities : CITIES[country] ?? []).slice(0, LIMIT.cities);
  if (!cities.length) return { searches: [], note: `Add the cities you sell in (Business profile → market) so organisation lists can run in ${market.country}.` };

  const base = { titles: null, keywords: null, auto: true as const, active: true as const, auto_email: o.autoEmail !== false };
  const out: AutoSearch[] = [];
  const skipped: string[] = [];
  let turn = 0;
  for (const off of offerings) {
    for (const kind of customersFor(off, india).slice(0, LIMIT.perOffering)) {
      for (const city of cities) {
        const dirs = gl ? directoriesFor(country, kind) : [];
        if (india && osmKindsFor(kind).length) {
          out.push({ ...base, provider: "osm", query: kind, city, country: "in", directory: null, offering_id: off.id, max_results: 20, every_days: 7 });
        } else if (dirs.length && o.serper) {
          // spread the searches over the country's directories, so all of them are used
          const d = dirs[turn++ % dirs.length];
          out.push({ ...base, provider: "directory", query: kind, city, country: d.gl, directory: d.id, offering_id: off.id, max_results: 15, every_days: 14 });
        } else if (o.serper && gl) {
          out.push({ ...base, provider: "serper", query: kind, city, country: gl, directory: null, offering_id: off.id, max_results: 20, every_days: 14 });
        } else if (o.google && gl) {
          out.push({ ...base, provider: "google", query: kind, city, country: gl, directory: null, offering_id: off.id, max_results: 20, every_days: 14 });
        } else if (!skipped.includes(kind)) skipped.push(kind);
      }
    }
    // decision makers by job title, once per offering (Apollo credits are limited per month in Keys)
    if (o.apollo && o.decisionMakers?.length) {
      const kinds = customersFor(off, india);
      out.push({
        ...base, provider: "apollo", query: kinds[0] ?? null, keywords: kinds.join(" "), titles: o.decisionMakers.slice(0, 4).join(", "),
        city: market.scope === "local" ? cities[0] : market.country, country: gl || "in", directory: null, offering_id: off.id, max_results: 20, every_days: 14,
      });
    }
  }
  // no duplicates (two offerings sold to the same customers)
  const seen = new Set<string>();
  let paid = 0;
  const unique = out.filter((s) => {
    const k = searchKey(s, false);
    if (seen.has(k)) return false;
    if (PAID.has(s.provider) && ++paid > LIMIT.paid) return false;
    seen.add(k);
    return true;
  });
  const unknown = offerings.filter((off) => !customersFor(off, india).length).map((off) => off.name).filter(Boolean);
  const note = [
    skipped.length ? `Not searched yet: ${skipped.slice(0, 4).join(", ")}. Save a free Serper key (Automation → Organisation lists → Keys) to search these.` : "",
    unknown.length ? `Write "Who buys it" for ${unknown.slice(0, 3).join(", ")} (Business profile) so organisation lists can be made for ${unknown.length === 1 ? "it" : "them"}.` : "",
  ].filter(Boolean).join(" ") || null;
  return { searches: unique.slice(0, LIMIT.lists), note };
}

/** What makes two searches "the same" (so one that already exists keeps its schedule). */
export const searchKey = (s: { provider?: string | null; directory?: string | null; query?: string | null; city?: string | null; country?: string | null; titles?: string | null; offering_id?: string | null }, withOffering = true) =>
  [s.provider, s.directory ?? "", String(s.query ?? "").toLowerCase(), String(s.city ?? "").toLowerCase(), s.country ?? "in", String(s.titles ?? "").toLowerCase(), withOffering ? s.offering_id ?? "" : ""].join("|");
