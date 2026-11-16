// Automatic sources: builds the searches for every active offering, so nobody has to add feeds by hand.
// Every offering gets buying-intent searches (tender, RFP, request for quotation, "looking for"),
// whatever its category and wherever the business sells. No city is needed.
//   • Bing News RSS (public news feed, free)       • Freelancer.com's public project search (free)
//   • the open web through Serper, when its key is saved (optional)
// deno-lint-ignore-file no-explicit-any
import { suggestKeywords } from "./web.ts";
import { DICT } from "./match.ts";
import { bingMarket, googleCountry, intentQueries, type Market, marketLabel, searchTerms } from "./intent.ts";

// Google News edition for a market (language + country); worldwide → the US English edition
const googleNews = (m: Market) => { const gl = (googleCountry(m) ?? "us").toUpperCase(); return { gl, hl: `en-${gl}` }; };

// words that make an auto-picked phrase worth searching (industry words, not "plinkmind builds")
const VOCAB = new Set([
  ...DICT.flatMap((d) => d.words.flatMap((w) => w.split(" "))).filter((w) => w.length > 2),
  "tour", "tours", "lab", "labs", "training", "simulation", "survey", "campaign", "app", "experience", "packaging", "portal", "content",
]);
const usefulPhrase = (p: string) => p.split(" ").some((w) => VOCAB.has(w)) && !/plinkmind/i.test(p);

// Ready searches per offering category (buying-intent phrases, India focus)
const BASE: { probe: string[]; news: string[]; freelancer: string[] }[] = [
  {
    probe: ["education"],
    news: ['"VR lab" school tender', '"virtual reality lab" school', '"AR VR lab" tender', '"smart classroom" tender', '"Atal Tinkering Lab" VR'],
    freelancer: ["virtual reality education", "ar vr learning app"],
  },
  {
    probe: ["health"],
    news: ['"medical simulation" lab tender', '"VR training" hospital India', '"skill lab" medical college tender'],
    freelancer: ["medical vr simulation"],
  },
  {
    probe: ["real", "estate"],
    news: ['"virtual tour" real estate project India', '"3D walkthrough" real estate', '"360 virtual tour" property'],
    freelancer: ["360 virtual tour", "3d walkthrough real estate"],
  },
  {
    probe: ["drone"],
    news: ['"drone survey" tender', '"drone services" tender India', '"aerial survey" tender'],
    freelancer: ["drone survey", "drone video"],
  },
  {
    probe: ["defence"],
    news: ['"iDEX" challenge VR OR drone OR simulator', '"training simulator" army tender', '"counter drone" tender India', '"virtual reality" Indian Army training'],
    freelancer: ["military training simulation"],
  },
  {
    probe: ["vr", "xr"],
    news: ['"augmented reality" campaign brand India', '"VR experience" launch India', '"AR experience" brand India'],
    freelancer: ["augmented reality app", "unity vr"],
  },
];

const norm = (s: string) => ` ${(s ?? "").toLowerCase().replace(/[^a-z0-9/]+/g, " ").trim()} `;

export const bingNewsUrl = (q: string, mkt = "en-IN") =>
  `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setmkt=${mkt}&qft=${encodeURIComponent('sortbydate="1"')}`;

export type AutoSource = {
  auto_key: string;
  name: string;
  kind: "rss" | "freelancer" | "websearch";
  url: string | null;
  query: string | null;
  offering_id: string;
};

const MAX_AUTO = 90;
// one offering's searches, most useful first: a news search, Google News, Freelancer, a web search, then the rest
function byPriority(list: AutoSource[]): AutoSource[] {
  const of = (p: string) => list.filter((s) => s.auto_key.startsWith(p));
  const lanes = [of("bing:"), of("gnews:"), of("freelancer:"), of("web:")];
  const out: AutoSource[] = [];
  for (let i = 0; lanes.some((l) => l.length > i); i++) for (const l of lanes) if (l[i]) out.push(l[i]);
  return out;
}

const INDIA: Market = { scope: "country", country: "India", cities: [] };

// The list of searches the finder should have right now, from the offerings and the target market.
// opts.web = a Serper key is saved, so open-web searches can run too.
export function wantedSources(offerings: any[], market: Market = INDIA, opts: { web?: boolean } = {}): AutoSource[] {
  const perOffering: AutoSource[][] = [];
  const mkt = bingMarket(market);
  const india = market.scope !== "worldwide" && /^india$/i.test(market.country ?? "");
  const where = marketLabel(market);
  for (const o of offerings) {
    const out: AutoSource[] = [];
    const key = norm(o.category?.trim() ? o.category : o.name ?? "");
    // ready-made searches for the categories PlinkMind itself sells (written for India)
    const base = india ? BASE.find((b) => b.probe.every((p) => key.includes(p))) : undefined;
    const short = String(o.name ?? "Offering").split("(")[0].trim();

    // no "Finder keywords" written? take the most repeated phrases from the description and use cases
    const guessed = String(o.keywords ?? "").trim()
      ? []
      : suggestKeywords(`${o.description ?? ""} ${o.use_cases ?? ""} ${o.description ?? ""}`, 8).filter(usefulPhrase).slice(0, 2);
    const withGuesses = { ...o, keywords: [...searchTerms(o), ...guessed].join(", ") };
    const q = intentQueries(withGuesses, market);

    const baseText = (base?.news ?? []).join(" ").toLowerCase();
    const news = [...(base?.news ?? []), ...q.news.filter((x) => !baseText.includes(x.split('"')[1]?.toLowerCase() ?? "~"))].slice(0, 7);

    for (const x of news) {
      out.push({
        auto_key: `bing:${o.id}:${mkt}:${x}`.slice(0, 300),
        name: `Auto · ${short} · ${x.replace(/ \(tender OR .*$/, "").replace(/"/g, "")} · ${where}`.slice(0, 200),
        kind: "rss",
        url: bingNewsUrl(x, mkt),
        query: null,
        offering_id: o.id,
      });
    }
    // the same first search on Google News too: it carries publishers Bing misses
    if (news[0]) {
      const g = googleNews(market);
      out.push({
        auto_key: `gnews:${o.id}:${g.gl}:${news[0]}`.slice(0, 300),
        name: `Auto · ${short} · Google News: ${news[0].replace(/ \(tender OR .*$/, "").replace(/"/g, "")} · ${where}`.slice(0, 200),
        kind: "rss",
        url: `https://news.google.com/rss/search?q=${encodeURIComponent(`${news[0]} when:14d`)}&hl=${g.hl}&gl=${g.gl}&ceid=${g.gl}:${g.hl.split("-")[0]}`,
        query: null,
        offering_id: o.id,
      });
    }
    // freelance projects are posted by buyers anywhere in the world
    for (const x of base?.freelancer ?? searchTerms(o, 1)) {
      out.push({
        auto_key: `freelancer:${o.id}:${x}`,
        name: `Auto · ${short} · Freelancer: ${x}`,
        kind: "freelancer",
        url: null,
        query: x,
        offering_id: o.id,
      });
    }
    if (opts.web) {
      for (const x of q.web) {
        out.push({
          auto_key: `web:${o.id}:${mkt}:${x}`.slice(0, 300),
          name: `Auto · ${short} · Web: ${x.replace(/"/g, "").slice(0, 70)}`.slice(0, 200),
          kind: "websearch",
          url: null,
          query: x,
          offering_id: o.id,
        });
      }
    }
    perOffering.push(byPriority(out));
  }
  // Every offering gets its fair share. With many offerings the total is capped, and the cap
  // is filled one search per offering at a time, so the last offerings are never left with none.
  const all: AutoSource[] = [];
  for (let i = 0; all.length < MAX_AUTO && perOffering.some((l) => l.length > i); i++) {
    for (const l of perOffering) if (l[i] && all.length < MAX_AUTO) all.push(l[i]);
  }
  return all;
}
