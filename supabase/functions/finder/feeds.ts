// Reads RSS / Atom feeds (incl. Google Alerts) and Freelancer.com project search.
// deno-lint-ignore-file no-explicit-any
import { XMLParser } from "npm:fast-xml-parser@4.5.0";

import { readCapped } from "./http.ts";
export { readCapped };

export type FoundItem = {
  url: string;
  title: string;
  summary: string;
  published_at: string | null;
  budget?: string | null;
  contact_email?: string | null; // when the platform gives the contact directly (e.g. IndiaMART enquiries)
  contact_phone?: string | null;
  deadline?: string | null;      // last date to apply (from the page or its tender document)
  doc_read?: boolean;            // its tender document (PDF) was read
};

const UA = "PlinkMind-OpportunityFinder/1.0 (+https://plinkmind.world)";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export function cleanText(s: unknown): string {
  let t = typeof s === "string" ? s : typeof s === "object" && s ? String((s as any)["#text"] ?? "") : String(s ?? "");
  for (let i = 0; i < 2; i++) {
    t = t
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/<[^>]+>/g, " ")
      .replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e) => {
        if (e[0] === "#") {
          const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
          return Number.isFinite(code) ? String.fromCodePoint(code) : m;
        }
        return ENTITIES[e.toLowerCase()] ?? m;
      });
  }
  return t.replace(/\s+/g, " ").trim();
}

// Google Alerts links go through google.com/url?...&url=REAL — keep the real address
export function realLink(href: string): string {
  try {
    const u = new URL(href);
    if (u.hostname.endsWith("google.com") && u.pathname === "/url") return u.searchParams.get("url") ?? u.searchParams.get("q") ?? href;
    // Bing News links go through bing.com/news/apiclick.aspx?...&url=REAL
    if (u.hostname.endsWith("bing.com") && /apiclick/i.test(u.pathname)) return u.searchParams.get("url") ?? href;
    return href;
  } catch {
    return href;
  }
}

const asArray = <T>(x: T | T[] | undefined): T[] => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);

function toIso(v: unknown): string | null {
  const s = cleanText(v);
  if (!s) return null;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

export function parseFeed(xml: string): FoundItem[] {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", textNodeName: "#text", cdataPropName: false as any });
  const doc = parser.parse(xml);
  const out: FoundItem[] = [];

  // RSS 2.0
  for (const it of asArray(doc?.rss?.channel?.item ?? doc?.["rdf:RDF"]?.item)) {
    const link = cleanText(it.link) || cleanText(it.guid);
    if (!link) continue;
    out.push({
      url: realLink(link),
      title: cleanText(it.title),
      summary: cleanText(it.description ?? it["content:encoded"]).slice(0, 1200),
      published_at: toIso(it.pubDate ?? it["dc:date"]),
    });
  }

  // Atom (Google Alerts)
  for (const e of asArray(doc?.feed?.entry)) {
    const links = asArray(e.link);
    const alt = links.find((l: any) => !l?.["@rel"] || l["@rel"] === "alternate") ?? links[0];
    const href = typeof alt === "string" ? alt : alt?.["@href"];
    if (!href) continue;
    out.push({
      url: realLink(href),
      title: cleanText(e.title),
      summary: cleanText(e.content ?? e.summary).slice(0, 1200),
      published_at: toIso(e.published ?? e.updated),
    });
  }
  return out.filter((i) => /^https?:\/\//.test(i.url) && i.title);
}

export async function fetchFeed(url: string): Promise<FoundItem[]> {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Feed answered ${res.status}`);
  const { text, cut } = await readCapped(res, 3_000_000);
  if (cut) throw new Error("Feed is too large");
  const items = parseFeed(text);
  if (!items.length && !/<(rss|feed|rdf)/i.test(text.slice(0, 2000))) throw new Error("This address is not an RSS or Atom feed");
  return items;
}

// Freelancer.com public project search (no login needed)
export async function fetchFreelancer(query: string): Promise<FoundItem[]> {
  const u = new URL("https://www.freelancer.com/api/projects/0.1/projects/active/");
  u.searchParams.set("query", query);
  u.searchParams.set("limit", "30");
  u.searchParams.set("compact", "true");
  u.searchParams.set("full_description", "true");
  const res = await fetch(u, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Freelancer answered ${res.status}`);
  const data = await res.json();
  return asArray(data?.result?.projects)
    .filter((p: any) => p?.seo_url && p?.title && !p?.nonpublic)
    .map((p: any) => {
      const cur = p.currency?.code ?? "";
      const b = p.budget ?? {};
      const budget = b.minimum || b.maximum
        ? `${cur} ${b.minimum ?? ""}${b.maximum ? `–${b.maximum}` : "+"}${p.type === "hourly" ? " /hr" : ""}`.trim()
        : null;
      return {
        url: `https://www.freelancer.com/projects/${p.seo_url}`,
        title: cleanText(p.title),
        summary: cleanText(p.description ?? p.preview_description).slice(0, 1200),
        published_at: p.time_submitted ? new Date(p.time_submitted * 1000).toISOString() : null,
        budget,
      };
    });
}
