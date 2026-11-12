// Scores a found item (title + summary) against PlinkMind's offerings.
// 0–100: how likely this is a real buyer need for one of our offerings.
// deno-lint-ignore-file no-explicit-any

// Words that signal each offering. Keyed by words found in the offering's category/name.
export const DICT: { probe: string[]; words: string[] }[] = [
  {
    probe: ["education"],
    words: [
      "vr lab", "virtual reality lab", "ar lab", "ar vr lab", "ar/vr lab", "smart class", "smart classroom",
      "immersive learning", "virtual lab", "stem lab", "atal tinkering", "3d learning", "edtech", "e-learning",
      "elearning", "classroom", "school", "schools", "college", "university", "students", "teachers",
      "vr training", "training simulation", "skill lab", "digital classroom",
    ],
  },
  {
    probe: ["health"],
    words: [
      "medical simulation", "surgical training", "vr therapy", "patient education", "healthcare", "hospital",
      "medical college", "medical", "doctors", "nursing", "rehabilitation", "anatomy", "clinical training", "medical training",
    ],
  },
  {
    probe: ["real", "estate"],
    words: [
      "virtual tour", "360 tour", "360 virtual tour", "3d tour", "walkthrough", "walk-through", "3d walkthrough",
      "architectural visualization", "architectural visualisation", "archviz", "real estate", "property",
      "builder", "developer", "sample flat", "show flat", "matterport", "interior visualization",
    ],
  },
  {
    probe: ["drone"],
    words: [
      "drone", "drones", "uav", "aerial survey", "aerial photography", "aerial videography", "aerial video",
      "drone survey", "drone mapping", "drone inspection", "photogrammetry", "lidar", "orthomosaic",
    ],
  },
  {
    probe: ["defence"],
    words: [
      "defence", "defense", "army", "indian army", "navy", "indian navy", "air force", "iaf", "military", "armed forces", "drdo", "idex",
      "disc", "ministry of defence", "dpsu", "soldier", "soldiers", "troops", "simulator", "simulators", "combat training",
      "training simulator", "counter drone", "anti drone", "surveillance", "tactical", "battlefield", "weapon training",
    ],
  },
  {
    probe: ["vr", "xr"],
    words: [
      "augmented reality", "virtual reality", "mixed reality", "ar app", "vr app", "ar filter", "webar",
      "ar experience", "vr experience", "metaverse", "xr", "ar", "vr", "unity", "unreal", "3d configurator",
      "immersive", "experiential marketing", "event activation", "hologram", "meta quest", "oculus", "apple vision",
    ],
  },
];

// Words that show someone wants to BUY or HIRE
const INTENT = [
  "tender", "tenders", "rfp", "rfq", "eoi", "expression of interest", "quotation", "quotations", "bid", "bids",
  "procurement", "supply and installation", "supply installation", "vendor", "vendors", "looking for", "need a",
  "need an", "we need", "required", "requirement", "hiring", "seeking", "wanted", "budget", "proposal", "proposals",
  "contract", "agency", "freelancer", "developer needed", "build me", "build a", "create a", "make a",
  "problem statement", "problem statements", "challenge", "grant", "solicits", "invites", "invited", "e-tender", "gem bid", "nit",
];

// Words that usually mean news, reports or jobs — not a buyer
const NEGATIVE = [
  "internship", "course", "courses", "certification", "job seeker", "free download", "salary", "resume", "cv",
  "tutorial", "stock", "share price", "market size", "market report", "cagr", "billion by", "forecast",
  "earnings", "ipo", "review:", "hands-on", "unboxing",
];

export const norm = (s: string) =>
  ` ${(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}/+-]+/gu, " ").replace(/\s+/g, " ").trim()} `;

const hasWord = (text: string, w: string) => text.includes(` ${norm(w).trim()} `);

export type MatchResult = { offering_id: string | null; score: number; matched: string[] };

export function scoreItem(title: string, summary: string, offerings: any[], hintOfferingId?: string | null): MatchResult {
  const t = norm(title);
  const all = norm(`${title} ${summary}`);

  let best: { id: string | null; pts: number; matched: string[] } = { id: null, pts: 0, matched: [] };

  for (const o of offerings) {
    const key = norm(o.category?.trim() ? o.category : (o.name ?? ""));
    const words = new Set<string>();
    for (const d of DICT) if (d.probe.every((p) => key.includes(p))) d.words.forEach((w) => words.add(w));
    for (const k of (o.keywords ?? "").split(",")) if (k.trim()) words.add(k.trim().toLowerCase());

    let pts = 0;
    const matched: string[] = [];
    for (const w of words) {
      if (!hasWord(all, w)) continue;
      const weight = w.length <= 2 ? 1 : w.includes(" ") ? 3 : 2;
      pts += hasWord(t, w) ? weight * 1.5 : weight;
      matched.push(w);
    }
    if (hintOfferingId && o.id === hintOfferingId) pts += 1.5;
    if (pts > best.pts) best = { id: o.id, pts, matched };
  }

  if (!best.id) return { offering_id: null, score: 0, matched: [] };

  let score = Math.min(60, best.pts * 8);
  const intentTitle = INTENT.some((w) => hasWord(t, w));
  const intentAny = intentTitle || INTENT.some((w) => hasWord(all, w));
  if (intentTitle) score += 30;
  else if (intentAny) score += 18;
  if (NEGATIVE.some((w) => hasWord(all, w))) score -= 30;

  return { offering_id: best.id, score: Math.max(0, Math.min(100, Math.round(score))), matched: best.matched.slice(0, 8) };
}

// Business contacts published in the post itself
// addresses that are never a real contact: system senders, placeholders, image names like logo@2x.png
const JUNK_EMAIL = /(example\.|noreply|no-reply|donotreply|\.(png|jpe?g|gif|webp|svg|css|js)$)/;

export function extractContacts(text: string): { email: string | null; phone: string | null } {
  const email = (text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? []).map((e) => e.toLowerCase()).find((e) => !JUNK_EMAIL.test(e)) ?? null;
  const m = text.replace(/[()]/g, " ").match(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/);
  return { email, phone: m ? m[0].replace(/[\s-]/g, "") : null };
}
