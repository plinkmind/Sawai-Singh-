// Automatic sources: builds the searches for every active offering, so nobody has to add feeds by hand.
// Uses Bing News RSS (public news feed) and Freelancer.com's public project search.
// deno-lint-ignore-file no-explicit-any
import { suggestKeywords } from "./web.ts";
import { DICT } from "./match.ts";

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

export const bingNewsUrl = (q: string) =>
  `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setmkt=en-IN&qft=${encodeURIComponent('sortbydate="1"')}`;

export type AutoSource = {
  auto_key: string;
  name: string;
  kind: "rss" | "freelancer";
  url: string | null;
  query: string | null;
  offering_id: string;
};

// The list of searches the finder should have right now, from the offerings
export function wantedSources(offerings: any[]): AutoSource[] {
  const out: AutoSource[] = [];
  for (const o of offerings) {
    const key = norm(o.category?.trim() ? o.category : o.name ?? "");
    const base = BASE.find((b) => b.probe.every((p) => key.includes(p)));
    const short = String(o.name ?? "Offering").split("(")[0].trim();

    // your own "Finder keywords" on the offering → extra news searches
    // no keywords written? take the most repeated phrases from the description and use cases
    const ownWords = String(o.keywords ?? "").trim()
      ? String(o.keywords).split(",")
      : suggestKeywords(`${o.description ?? ""} ${o.use_cases ?? ""} ${o.description ?? ""}`, 8).filter(usefulPhrase).slice(0, 3);
    const custom = ownWords.map((k) => k.trim()).filter((k) => k.length >= 3).slice(0, 4)
      .map((k) => `"${k}" (tender OR requirement OR RFP OR "looking for")`);

    const baseText = (base?.news ?? []).join(" ").toLowerCase();
    const news = [...(base?.news ?? []), ...custom.filter((q) => !baseText.includes(q.split('"')[1]?.toLowerCase() ?? "~"))];
    if (!news.length && o.name) news.push(`"${short}" tender India`);

    for (const q of news) {
      out.push({
        auto_key: `bing:${o.id}:${q}`.slice(0, 300),
        name: `Auto · ${short} · ${q.replace(/ \(tender OR .*\)$/, "")}`,
        kind: "rss",
        url: bingNewsUrl(q),
        query: null,
        offering_id: o.id,
      });
    }
    for (const q of base?.freelancer ?? []) {
      out.push({
        auto_key: `freelancer:${o.id}:${q}`,
        name: `Auto · ${short} · Freelancer: ${q}`,
        kind: "freelancer",
        url: null,
        query: q,
        offering_id: o.id,
      });
    }
  }
  return out.slice(0, 80);
}
