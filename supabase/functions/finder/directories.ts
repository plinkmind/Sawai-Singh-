// Business directories (Yelp, Yellow Pages, Yell, Gelbe Seiten…) as a way to FIND organisations.
//
// How it stays on the right side of the directories' terms:
//   • PlinkMind never opens or copies the directory's own pages. It asks Google (through Serper) which
//     listings exist on that directory for "<kind of business> <city>", and keeps only the business NAME.
//   • The business's own website is then looked up, and the contact details come from that website
//     (exactly like the map searches). Nothing from the directory listing is saved.
//   • Directories that forbid using them for email or phone marketing are not offered (e.g. the DMCC
//     member directory says so on its search page).
//
// To add a directory: one row here and the same `id` in src/finder/directories.js (a test checks both match).

export type Directory = {
  id: string; name: string; country: string; gl: string;
  domains: string[];
  listing?: RegExp;            // what a single business's page looks like (others are category / search pages)
};

export const DIRECTORIES: Directory[] = [
  // United States
  { id: "yelp_us", name: "Yelp (US)", country: "United States", gl: "us", domains: ["yelp.com"], listing: /\/biz\// },
  { id: "yellowpages_us", name: "Yellow Pages (US)", country: "United States", gl: "us", domains: ["yellowpages.com"], listing: /\/mip\// },
  { id: "bbb", name: "BBB — Better Business Bureau", country: "United States", gl: "us", domains: ["bbb.org"], listing: /\/profile\// },
  // Canada
  { id: "yellowpages_ca", name: "YellowPages.ca", country: "Canada", gl: "ca", domains: ["yellowpages.ca"], listing: /\/bus\// },
  { id: "canada411", name: "Canada411", country: "Canada", gl: "ca", domains: ["canada411.ca"], listing: /\/business\// },
  { id: "411ca", name: "411.ca", country: "Canada", gl: "ca", domains: ["411.ca"], listing: /\/business\// },
  { id: "yelp_ca", name: "Yelp (Canada)", country: "Canada", gl: "ca", domains: ["yelp.ca"], listing: /\/biz\// },
  // Germany
  { id: "gelbeseiten", name: "Gelbe Seiten", country: "Germany", gl: "de", domains: ["gelbeseiten.de"], listing: /\/gsbiz\// },
  { id: "dasoertliche", name: "Das Örtliche", country: "Germany", gl: "de", domains: ["dasoertliche.de"] },
  { id: "wlw", name: "wlw.de — Wer liefert was (B2B suppliers)", country: "Germany", gl: "de", domains: ["wlw.de"], listing: /\/firma\// },
  // United Kingdom
  { id: "yell", name: "Yell", country: "United Kingdom", gl: "uk", domains: ["yell.com"], listing: /\/biz\// },
  { id: "thomsonlocal", name: "Thomson Local", country: "United Kingdom", gl: "uk", domains: ["thomsonlocal.com"] },
  { id: "freeindex", name: "FreeIndex", country: "United Kingdom", gl: "uk", domains: ["freeindex.co.uk"], listing: /\/profile/ },
  { id: "scoot", name: "Scoot", country: "United Kingdom", gl: "uk", domains: ["scoot.co.uk"] },
  { id: "yelp_uk", name: "Yelp (UK)", country: "United Kingdom", gl: "uk", domains: ["yelp.co.uk"], listing: /\/biz\// },
  // Australia
  { id: "truelocal", name: "True Local", country: "Australia", gl: "au", domains: ["truelocal.com.au"], listing: /\/business\// },
  { id: "yellowpages_au", name: "Yellow Pages (Australia)", country: "Australia", gl: "au", domains: ["yellowpages.com.au"], listing: /listing/ },
  { id: "dlook", name: "dLook", country: "Australia", gl: "au", domains: ["dlook.com.au"] },
  { id: "yelp_au", name: "Yelp (Australia)", country: "Australia", gl: "au", domains: ["yelp.com.au"], listing: /\/biz\// },
  // United Arab Emirates
  { id: "yellowpages_uae", name: "Yellow Pages UAE", country: "United Arab Emirates", gl: "ae", domains: ["yellowpages-uae.com", "yellowpages.ae"] },
  { id: "emiratesbd", name: "Emirates Business Directory (EmiratesBD)", country: "United Arab Emirates", gl: "ae", domains: ["emiratesbd.ae", "emiratesbd.com"] },
];

export const directoryById = (id: string | null | undefined) => DIRECTORIES.find((d) => d.id === id) ?? null;

/** The Google search that lists a directory's pages for this kind of business in this city. */
export function directoryQuery(d: Directory, what: string, city: string): string {
  const sites = d.domains.map((x) => `site:${x}`).join(" OR ");
  return `${d.domains.length > 1 ? `(${sites})` : sites} ${what} ${city}`.replace(/\s+/g, " ").trim();
}

// category / search / "best 10" pages, not one business
const LIST_PAGE = /^(the\s+)?(best|top)\b|\b(near me|near you)\b|^\d+\s|\b\d+\s+(best|top|results?|listings?|businesses|companies)\b|\b(results? for|search results|directory of|list of|find (the )?best|categories)\b/i;
const NOISE = /\b(updated\s+\d{4}|\d+\s+reviews?|reviews?|ratings?|photos|opening hours|öffnungszeiten|telefonnummer|tel\.?|phone number|address|adresse|contact details|bewertungen|kontakt)\b/gi;

/** "Acme Dental - Toronto, ON - Yelp" → "Acme Dental". Null when it's a list or category page. */
export function listingName(title: string, url: string, d: Directory): string | null {
  const t = String(title ?? "").replace(/\s+/g, " ").trim();
  if (!t || LIST_PAGE.test(t)) return null;
  if (d.listing && !d.listing.test(url)) return null;
  let name = t.split(/\s+[|–—·]\s+|\s+-\s+|:\s+/)[0] ?? "";
  name = name
    .replace(/\s+(in|à|in der|bei)\s+[A-ZÄÖÜ][\w.'’\- ]*(,\s*[A-Z]{2,3})?$/u, "")   // "… in Toronto, ON"
    .replace(/,\s*[A-Z][\w.'’ -]*,?\s*[A-Z]{2,3}\s*\d*$/u, "")                     // "…, Calgary, AB"
    .replace(NOISE, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/[\s,.\-–|:]+$/u, "")
    .trim();
  if (name.length < 3 || name.length > 90) return null;
  const site = d.name.split(/[\s(—]/)[0].toLowerCase();
  if (name.toLowerCase() === site || /^(home|login|sign in|categories|search)$/i.test(name)) return null;
  return name;
}

/** Do these two names mean the same business? ("Acme Dental Care" ≈ "ACME Dental Care Ltd") */
export function sameBusiness(a: string, b: string): boolean {
  const words = (s: string) => new Set(String(s).toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N} ]/gu, " ")
    .split(/\s+/).filter((w) => w.length > 1 && !/^(the|and|und|ltd|llc|inc|gmbh|co|pty|limited|corp|company|fze|fzco|plc|der|die|das)$/.test(w)));
  const x = words(a), y = words(b);
  if (!x.size || !y.size) return false;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / Math.min(x.size, y.size) >= 0.6;
}

// big sites that are never "the business's own website"
export const NOT_OWN_SITE = /(^|\.)(yelp|yellowpages|yellowpages-uae|bbb|canada411|411|gelbeseiten|dasoertliche|wlw|yell|thomsonlocal|freeindex|scoot|truelocal|dlook|emiratesbd|facebook|instagram|linkedin|twitter|x|youtube|tripadvisor|google|bing|apple|foursquare|mapquest|hotfrog|cylex|tiktok|pinterest|wikipedia|indeed|glassdoor|trustpilot|houzz|angi|thumbtack|nextdoor|manta|zoominfo|dnb|opencorporates|companieshouse|northdata|kompass|europages|justdial|indiamart)\.[a-z.]{2,8}$/i;

type SerperOrganic = { title?: string; link?: string; snippet?: string };

async function serper(key: string, path: "search" | "places", body: Record<string, unknown>) {
  const res = await fetch(`https://google.serper.dev/${path}`, {
    method: "POST",
    headers: { "X-API-KEY": key, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  // deno-lint-ignore no-explicit-any
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Serper: ${j?.message ?? res.status}${res.status === 401 || res.status === 403 ? " — check the Serper API key, or its credits" : ""}`);
  return j;
}

/** Business names listed on a directory for "<what> <city>" (from Google's index, not the directory itself). */
export async function directoryNames(key: string, d: Directory, what: string, city: string, max: number): Promise<{ name: string; listing: string }[]> {
  const q = directoryQuery(d, what, city);
  const out: { name: string; listing: string }[] = [];
  const seen = new Set<string>();
  for (let page = 1; page <= 3 && out.length < max; page++) {
    const j = await serper(key, "search", { q, gl: d.gl, num: 10, page });
    const list: SerperOrganic[] = j.organic ?? [];
    for (const r of list) {
      const name = listingName(String(r.title ?? ""), String(r.link ?? ""), d);
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      out.push({ name, listing: String(r.link) });
    }
    if (list.length < 10) break;
  }
  return out.slice(0, max);
}

const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };

/** The business's own website: the map listing first, then an ordinary web search. */
export async function ownWebsite(key: string, name: string, city: string, gl: string): Promise<string | null> {
  const places = await serper(key, "places", { q: `${name} ${city}`, gl }).catch(() => null);
  for (const p of places?.places ?? []) {
    if (p.website && sameBusiness(name, String(p.title ?? "")) && !NOT_OWN_SITE.test(hostOf(String(p.website)))) return String(p.website);
  }
  const web = await serper(key, "search", { q: `"${name}" ${city}`, gl, num: 10 }).catch(() => null);
  for (const r of (web?.organic ?? []) as SerperOrganic[]) {
    const host = hostOf(String(r.link ?? ""));
    if (!host || NOT_OWN_SITE.test(host)) continue;
    const hostWords = host.split(".")[0].replace(/-/g, " ");
    if (sameBusiness(name, String(r.title ?? "")) || sameBusiness(name, hostWords) || host.replace(/[^a-z0-9]/g, "").includes(name.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8))) {
      return `https://${host}`;
    }
  }
  return null;
}
