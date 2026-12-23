// Scores a found item (title + summary) against PlinkMind's offerings.
// 0–100: how likely this is a real buyer need for one of our offerings.
// deno-lint-ignore-file no-explicit-any

// Words that signal each offering, keyed by words found in the offering's category/name.
//   words   = the thing itself ("vr lab", "drone survey"): a real match needs at least one of these
//   context = who buys it ("school", "hospital", "army"): only adds a little, and only next to a real match.
// Everyday words like "school" or "property" used to count as a match on their own, so any news story
// about a school was saved as an opportunity. Now they only support a match.
export const DICT: { probe: string[]; words: string[]; context: string[] }[] = [
  {
    probe: ["education"],
    words: [
      "vr lab", "virtual reality lab", "ar lab", "ar vr lab", "ar/vr lab", "xr lab", "smart class", "smart classroom",
      "immersive learning", "virtual lab", "stem lab", "atal tinkering", "3d learning", "edtech", "e-learning",
      "elearning", "vr training", "training simulation", "skill lab", "digital classroom", "vr content", "ar content",
    ],
    context: ["classroom", "school", "schools", "college", "colleges", "university", "students", "teachers", "education department"],
  },
  {
    probe: ["health"],
    words: [
      "medical simulation", "surgical training", "vr therapy", "patient education", "clinical training", "medical training",
      "anatomy lab", "3d anatomy", "simulation lab", "skills lab",
    ],
    context: ["healthcare", "hospital", "hospitals", "medical college", "medical", "doctors", "nursing", "rehabilitation", "aiims"],
  },
  {
    probe: ["real", "estate"],
    words: [
      "virtual tour", "360 tour", "360 virtual tour", "3d tour", "3d walkthrough", "walkthrough video",
      "architectural visualization", "architectural visualisation", "archviz", "sample flat", "show flat", "matterport",
      "interior visualization", "3d rendering", "3d renders",
    ],
    context: ["real estate", "property", "builder", "developer", "apartments", "township"],
  },
  {
    probe: ["drone"],
    words: [
      "drone", "drones", "uav", "uavs", "aerial survey", "aerial photography", "aerial videography", "aerial video",
      "drone survey", "drone mapping", "drone inspection", "photogrammetry", "lidar", "orthomosaic", "drone show",
    ],
    context: ["survey", "mapping", "inspection", "agriculture spraying"],
  },
  {
    probe: ["defence"],
    words: [
      "counter drone", "anti drone", "simulator", "simulators", "combat training", "training simulator", "weapon training",
      "firing simulator", "vr simulator", "simulation training",
    ],
    context: [
      "defence", "defense", "army", "indian army", "navy", "indian navy", "air force", "iaf", "military", "armed forces", "drdo", "idex",
      "ministry of defence", "dpsu", "soldier", "soldiers", "troops", "tactical", "battlefield", "paramilitary", "crpf", "bsf",
    ],
  },
  {
    probe: ["vr", "xr"],
    words: [
      "augmented reality", "virtual reality", "mixed reality", "extended reality", "ar app", "vr app", "ar filter", "webar",
      "ar experience", "vr experience", "metaverse", "3d configurator", "experiential marketing", "event activation",
      "hologram", "holographic", "meta quest", "oculus", "apple vision", "vr headset", "vr headsets", "ar glasses",
      "vr development", "ar development", "ar/vr", "ar vr", "vr game", "ar game",
    ],
    context: ["ar", "vr", "xr", "unity", "unreal", "immersive", "3d"],
  },
];

// Someone is asking to BUY (strongest first). Words that appear in any news story ("budget", "contract",
// "challenge", "agency", "proposal", "create a") are no longer counted as buying signals.
const STRONG = [
  "tender", "tenders", "e-tender", "etender", "rfp", "rfq", "eoi", "expression of interest", "quotation", "quotations",
  "bid", "bids", "gem bid", "procurement", "supply and installation", "supply installation", "supply installation and commissioning",
  "request for proposal", "request for proposals", "request for quotation", "request for quotations", "request for quote",
  "invitation to bid", "empanelment", "notice inviting tender", "nit", "quotes invited", "bids invited", "tenders invited",
];
const REQUEST = [
  "looking for", "we need", "need a", "need an", "need someone", "seeking", "wanted", "required", "requirement",
  "vendor needed", "vendors needed", "vendor required", "supplier needed", "suppliers needed", "looking to hire",
  "developer needed", "build me", "recommend a", "any recommendations", "outsource", "who can make", "who can build",
];
const INTENT = [...STRONG, ...REQUEST];

// Never a buyer: jobs, courses, market reports, finished awards, share prices
const HARD_NEGATIVE = [
  "internship", "internships", "course", "courses", "certification", "job seeker", "free download", "salary", "resume", "cv",
  "tutorial", "stock", "share price", "shares", "market size", "market report", "market research report", "cagr", "billion by",
  "forecast", "earnings", "ipo", "review:", "hands-on", "unboxing", "vacancy", "vacancies", "recruitment", "walk-in",
  "job opening", "job openings", "we are hiring", "we're hiring", "careers", "admission", "admissions", "scholarship",
  "contract awarded", "awarded to", "bags order", "bags contract", "wins contract", "won the contract", "bagged",
  "results declared", "answer key", "syllabus",
];
// Usually news, not a buyer — ignored when a tender or RFP is named in the title
const NEWS = [
  "launches", "launched", "unveils", "unveiled", "inaugurates", "inaugurated", "inauguration", "partners with",
  "partnership with", "collaborates", "collaboration with", "signs mou", "mou with", "said on", "minister said",
  "opinion", "editorial", "op-ed", "explained", "how to", "top 10", "best ", "webinar", "summit", "expo", "conference",
  "award", "awards", "felicitated", "celebrates", "visited", "visit to",
];

export const norm = (s: string) =>
  ` ${(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}/+-]+/gu, " ").replace(/\s+/g, " ").trim()} `;

const hasWord = (text: string, w: string) => text.includes(` ${norm(w).trim()} `);

export type MatchResult = { offering_id: string | null; score: number; matched: string[] };

// words too common to say anything about an offering
const STOP = new Set(("and the for with from your our you their this that into over under more most best new all any are can will has have " +
  "services service solutions solution products product company companies business india indian based custom customised customized " +
  "professional quality provider providers system systems development management").split(" "));

// The offering's own name says what it is, whatever its category. "Payroll software for
// schools" → the whole name, plus "payroll" and "software". This is what lets the finder
// work for any business, not only the categories in DICT.
export function nameTerms(name: string): { phrase: string | null; words: string[] } {
  const clean = norm(String(name ?? "").split("(")[0]).trim();
  const words = clean.split(" ").filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w));
  return { phrase: clean.includes(" ") && clean.length <= 60 ? clean : null, words: [...new Set(words)].slice(0, 6) };
}

export function scoreItem(title: string, summary: string, offerings: any[], hintOfferingId?: string | null): MatchResult {
  const t = norm(title);
  const all = norm(`${title} ${summary}`);

  let best: { id: string | null; pts: number; matched: string[] } = { id: null, pts: 0, matched: [] };

  for (const o of offerings) {
    const key = norm(o.category?.trim() ? o.category : (o.name ?? ""));
    const words = new Set<string>();
    const context = new Set<string>();
    for (const d of DICT) {
      if (!d.probe.every((p) => key.includes(p))) continue;
      d.words.forEach((w) => words.add(w));
      d.context.forEach((w) => context.add(w));
    }
    // the keywords you write for an offering are the thing itself
    for (const k of (o.keywords ?? "").split(",")) if (k.trim()) words.add(k.trim().toLowerCase());
    const own = nameTerms(o.name ?? "");
    if (own.phrase) words.add(own.phrase);

    let pts = 0;
    const matched: string[] = [];
    // Single words of the name count for less than a written keyword, and only when
    // enough of them appear together: one shared word ("reality", "software") proves nothing.
    const hits = own.words.filter((w) => !words.has(w) && !context.has(w) && hasWord(all, w));
    if (hits.length >= Math.min(2, own.words.length)) {
      for (const w of hits) {
        pts += hasWord(t, w) ? 1.5 : 1;
        matched.push(w);
      }
    }
    for (const w of words) {
      if (!hasWord(all, w)) continue;
      const weight = w.length <= 2 ? 1 : w.includes(" ") ? 3 : 2;
      pts += hasWord(t, w) ? weight * 1.5 : weight;
      matched.push(w);
    }
    // no product term at all → not a match, however many "school"s or "hospital"s the text has
    if (pts === 0) continue;
    const ctx = [...context].filter((w) => !words.has(w) && hasWord(all, w));
    pts += Math.min(2, ctx.length);
    matched.push(...ctx.slice(0, 2));
    if (hintOfferingId && o.id === hintOfferingId) pts += 1.5;
    if (pts > best.pts) best = { id: o.id, pts, matched };
  }

  if (!best.id) return { offering_id: null, score: 0, matched: [] };

  let score = Math.min(55, best.pts * 8);
  const strongTitle = STRONG.some((w) => hasWord(t, w));
  const strongAny = strongTitle || STRONG.some((w) => hasWord(all, w));
  const requestTitle = REQUEST.some((w) => hasWord(t, w));
  const requestAny = requestTitle || REQUEST.some((w) => hasWord(all, w));
  if (strongTitle) score += 35;
  else if (requestTitle) score += 25;
  else if (strongAny) score += 25;
  else if (requestAny) score += 15;
  // no sign that anyone wants to buy: at most 40, below the default bar of 55
  else score = Math.min(score, 40);
  if (HARD_NEGATIVE.some((w) => hasWord(all, w))) score -= 40;
  else if (!strongTitle && NEWS.some((w) => hasWord(all, w))) score -= 25;

  return { offering_id: best.id, score: Math.max(0, Math.min(100, Math.round(score))), matched: best.matched.slice(0, 8) };
}

/** Does the text read like someone asking to buy or hire (whatever the subject)? */
export const hasBuyingIntent = (title: string, summary = "") => {
  const all = norm(`${title} ${summary}`);
  const t = norm(title);
  if (HARD_NEGATIVE.some((w) => hasWord(all, w))) return false;
  if (!STRONG.some((w) => hasWord(t, w)) && NEWS.some((w) => hasWord(all, w))) return false;
  return INTENT.some((w) => hasWord(all, w));
};

// Business contacts published in the post itself
// addresses that are never a real contact: system senders, placeholders, image names like logo@2x.png
const JUNK_EMAIL = /(example\.|noreply|no-reply|donotreply|\.(png|jpe?g|gif|webp|svg|css|js)$)/;

export function extractContacts(text: string): { email: string | null; phone: string | null } {
  const email = (text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? []).map((e) => e.toLowerCase()).find((e) => !JUNK_EMAIL.test(e)) ?? null;
  const m = text.replace(/[()]/g, " ").match(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/);
  return { email, phone: m ? m[0].replace(/[\s-]/g, "") : null };
}
