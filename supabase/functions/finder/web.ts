// Reading ordinary web pages: listing pages (iDEX challenges, tender portals), item pages, and your own website.
// Always checks the site's robots.txt first and never reads pages the site asks bots not to read.
// deno-lint-ignore-file no-explicit-any
import { cleanText, type FoundItem, readCapped } from "./feeds.ts";
import { DICT, norm } from "./match.ts";

export const BOT_NAME = "PlinkMindBot";
const UA = `Mozilla/5.0 (compatible; ${BOT_NAME}/1.0; +https://plinkmind.world)`;

// ───────────── robots.txt ─────────────
const robotsCache = new Map<string, { allow: string[]; disallow: string[] }>();

async function robotsFor(origin: string) {
  if (robotsCache.has(origin)) return robotsCache.get(origin)!;
  let rules = { allow: [] as string[], disallow: [] as string[] };
  try {
    const res = await fetch(`${origin}/robots.txt`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10000) });
    if (res.ok) rules = parseRobots(await res.text());
  } catch { /* no robots.txt = allowed */ }
  robotsCache.set(origin, rules);
  return rules;
}

// rules for "User-agent: *" or our own name
export function parseRobots(txt: string) {
  const groups: { agents: string[]; allow: string[]; disallow: string[] }[] = [];
  let cur: { agents: string[]; allow: string[]; disallow: string[] } | null = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([\w-]+)\s*:\s*(.*)$/);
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

const ruleMatches = (rule: string, path: string) => {
  const re = new RegExp("^" + rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
  return re.test(path);
};

export async function robotsAllowed(url: string): Promise<boolean> {
  const u = new URL(url);
  const { allow, disallow } = await robotsFor(u.origin);
  const path = u.pathname + u.search;
  const longest = (rules: string[]) => Math.max(-1, ...rules.filter((r) => ruleMatches(r, path)).map((r) => r.length));
  return longest(allow) >= longest(disallow);
}

// ───────────── fetching ─────────────
// Reads any address once (robots.txt respected) and tells what it is: page, feed or data
export async function probeUrl(url: string): Promise<{ type: string; text: string; finalUrl: string }> {
  if (!/^https?:\/\//i.test(url)) throw new Error("Address must start with https://");
  if (!(await robotsAllowed(url))) throw new Error("This site's robots.txt does not allow automated reading of this page, so it can't be used");
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.5" },
    redirect: "follow",
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 401 || res.status === 403) throw new Error(`The site refused access (${res.status}). It may need a login or an API key`);
  if (!res.ok) throw new Error(`Page answered ${res.status}`);
  const { text, cut } = await readCapped(res, 3_000_000);
  if (cut) throw new Error("Page is too large");
  return { type: res.headers.get("content-type") ?? "", text, finalUrl: res.url || url };
}

export async function fetchHtml(url: string): Promise<string> {
  if (!/^https?:\/\//i.test(url)) throw new Error("Address must start with https://");
  if (!(await robotsAllowed(url))) throw new Error("This site's robots.txt does not allow automated reading of this page");
  const get = () => fetch(url, {
    headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml" },
    redirect: "follow",
    signal: AbortSignal.timeout(20000),
  });
  let res: Response;
  try {
    res = await get();
  } catch {
    // a dropped connection is often a passing fault: one more try before reporting it
    await new Promise((r) => setTimeout(r, 1500));
    try {
      res = await get();
    } catch (e) {
      const m = String((e as Error)?.message ?? e);
      throw new Error(/timed? ?out|abort/i.test(m) ? "The site did not answer in time" : "The site closed the connection (it may not accept automated reading)");
    }
  }
  if (!res.ok) throw new Error(`Page answered ${res.status}`);
  const type = res.headers.get("content-type") ?? "";
  if (type && !/html|xml|text/i.test(type)) throw new Error("This address is not a web page");
  // the first 1.5 MB is plenty for a listing or a contact page; the rest isn't downloaded
  return (await readCapped(res, 1_500_000)).text;
}

const stripNoise = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|iframe|head)\b[\s\S]*?<\/\1>/gi, " ");

// words that mean a link is site navigation, not an item
const NAV = /^(home|about( us)?|contact( us)?|login|log in|sign ?in|sign ?up|register|privacy|terms|faq|faqs|help|sitemap|careers|gallery|read more|view more|more|click here|details|view|download|apply( now)?|next|previous|back|skip to (main )?content|screen reader( access)?|english|hindi|हिन्दी|last date.*|closed|open|subscribe|feedback|disclaimer|accessibility|search)$/i;

// A listing page → one item per meaningful link (title = link text, summary = text right after it)
export function extractListing(html: string, baseUrl: string): FoundItem[] {
  const clean = stripNoise(html);
  const base = new URL(baseUrl);
  const out = new Map<string, FoundItem>();
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    const href = m[1].match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href || /^(#|javascript:|mailto:|tel:)/i.test(href)) continue;
    let url: URL;
    try { url = new URL(href.replace(/&amp;/g, "&"), base); } catch { continue; }
    if (!/^https?:$/.test(url.protocol)) continue;
    if (/\.(jpg|jpeg|png|gif|svg|webp|css|js|ico|zip)$/i.test(url.pathname)) continue;
    const title = cleanText(m[2] || m[1].match(/title\s*=\s*["']([^"']+)["']/i)?.[1] || "");
    if (title.length < 5 || title.length > 400 || !/[a-z]/i.test(title) || NAV.test(title)) continue;
    if (url.href === base.href) continue;
    // the text right after the link, up to the next row / list item / link (so rows don't mix)
    const tail = clean.slice(re.lastIndex, re.lastIndex + 1500);
    const stop = tail.search(/<\/tr>|<\/li>|<a\b/i);
    const after = cleanText(stop >= 0 ? tail.slice(0, stop) : tail).slice(0, 400);
    const key = url.href.split("#")[0];
    if (!out.has(key)) out.set(key, { url: key, title, summary: after, published_at: null });
  }

  // Tender tables where the title is plain text (no link), e.g. CPPP "Latest Active Tenders":
  // one item per table row, title = the longest cell, summary = the other cells
  const titles = new Set([...out.values()].map((i) => i.title.toLowerCase()));
  for (const row of clean.match(/<tr\b[\s\S]*?<\/tr>/gi) ?? []) {
    if (/<a\b[^>]*href/i.test(row) || /<th\b/i.test(row)) continue;
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => cleanText(c[1])).filter(Boolean);
    if (cells.length < 3) continue;
    const title = cells.reduce((a, b) => (b.length > a.length ? b : a), "");
    if (title.length < 15 || title.length > 400 || !/[a-z]{3}/i.test(title) || NAV.test(title) || titles.has(title.toLowerCase())) continue;
    titles.add(title.toLowerCase());
    const key = `${base.href.split("#")[0]}#t-${hashText(title)}`;
    out.set(key, { url: key, title, summary: cells.filter((c) => c !== title).join(" · ").slice(0, 400), published_at: null });
  }
  return [...out.values()].slice(0, 150);
}

function hashText(t: string) {
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// The readable text of a page (for following an item to its own page, and for website import)
export function pageText(html: string): string {
  const body = stripNoise(html).replace(/<(nav|footer|header)\b[\s\S]*?<\/\1>/gi, " ");
  return cleanText(body).slice(0, 6000);
}

// ───────────── keywords ─────────────
const STOP = new Set(("a an the and or but if of to in on at for with from by is are was were be been being am i you we they he she it this that these those my your our their " +
  "me us do does did have has had can could would should will shall may might not no yes all any some more most other such only own same so than too very just also into over " +
  "about after before under again further then once here there when where why how what which who whom each few both its it's s t don now new get got use using used make made " +
  "us our we're you're home contact page site website read more click view learn services service solutions solution company india pvt ltd limited copyright reserved rights " +
  "build builds built create creates add adds engage engages drive driving transform transforms double help helps offer offers provide provides deliver delivers enable enables bring brings let lets best great").split(" "));

export function suggestKeywords(text: string, max = 6): string[] {
  const words = (text ?? "").toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length > 1);
  const counts = new Map<string, number>();
  for (let i = 0; i < words.length - 1; i++) {
    const [a, b] = [words[i], words[i + 1]];
    if (STOP.has(a) || STOP.has(b) || /^\d+$/.test(a) || /^\d+$/.test(b)) continue;
    const k = `${a} ${b}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()].filter(([, c]) => c >= 2).sort((x, y) => y[1] - x[1]).slice(0, max).map(([k]) => k);
}

// ───────────── Connect your website → suggested offerings ─────────────
const CATEGORY_NAMES: Record<string, { category: string; name: string }> = {
  // neutral names: the company renames them in Offerings (this only says which area its site talks about)
  education: { category: "Education", name: "Education solutions" },
  health: { category: "Healthcare", name: "Healthcare solutions" },
  "real estate": { category: "Real Estate", name: "Real estate solutions" },
  drone: { category: "Drone", name: "Drone services" },
  defence: { category: "Defence", name: "Defence solutions" },
  "vr xr": { category: "VR/XR", name: "VR / XR experiences" },
};

export async function importSite(siteUrl: string) {
  const start = new URL(siteUrl.startsWith("http") ? siteUrl : `https://${siteUrl}`);
  const pages: { url: string; title: string; headings: string[]; paras: string[]; text: string }[] = [];
  const errors: string[] = [];

  const readPage = async (url: string) => {
    const html = await fetchHtml(url);
    const noScripts = stripNoise(html);
    const title = cleanText(noScripts.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
    const meta = cleanText(html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i)?.[1] ?? "");
    const headings = [...noScripts.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map((x) => cleanText(x[1])).filter((t) => t.length >= 3 && t.length <= 120);
    const paras = [meta, ...[...noScripts.matchAll(/<(p|li)[^>]*>([\s\S]*?)<\/\1>/gi)].map((x) => cleanText(x[2]))].filter((t) => t.length >= 40 && t.length <= 600);
    pages.push({ url, title, headings, paras, text: pageText(html) });
    return html;
  };

  const homeHtml = await readPage(start.href);
  // a few pages linked from the home page on the same site (services, solutions, products…)
  const links = extractListing(homeHtml, start.href)
    .map((i) => i.url)
    .filter((u) => { try { const x = new URL(u); return x.host === start.host && x.pathname.split("/").filter(Boolean).length <= 2; } catch { return false; } });
  const priority = (u: string) => (/(service|solution|product|offer|industr|vr|ar|xr|drone|real|estate|health|educat|defen|tour)/i.test(u) ? 0 : 1);
  for (const u of [...new Set(links)].sort((a, b) => priority(a) - priority(b)).slice(0, 8)) {
    try { await readPage(u); } catch (e) { errors.push(`${u}: ${e instanceof Error ? e.message : e}`); }
  }

  // which categories the site talks about, and the best words/description for each
  const drafts: any[] = [];
  for (const d of DICT) {
    const key = d.probe.join(" ");
    const meta = CATEGORY_NAMES[key];
    if (!meta) continue;
    let hits = 0;
    const found = new Map<string, number>();
    let bestPage = pages[0];
    let bestPageHits = 0;
    for (const p of pages) {
      const t = norm(`${p.title} ${p.headings.join(" ")} ${p.text}`);
      let ph = 0;
      for (const w of d.words) {
        const n = t.split(` ${norm(w).trim()} `).length - 1;
        if (n > 0) { found.set(w, (found.get(w) ?? 0) + n); ph += n; }
      }
      hits += ph;
      if (ph > bestPageHits) { bestPageHits = ph; bestPage = p; }
    }
    // generic words ("vr", "school") alone don't make an offering
    const strong = [...found.keys()].filter((w) => w.length > 3);
    if (hits < 3 || strong.length < 2) continue;

    const wordsIn = (s: string) => d.words.some((w) => norm(s).includes(` ${norm(w).trim()} `));
    const heading = bestPage.headings.find((h) => wordsIn(h) && h.split(" ").length <= 8);
    const description = bestPage.paras.find((p) => wordsIn(p)) ?? bestPage.paras[0] ?? "";
    const keywords = [
      ...[...found.entries()].filter(([w]) => w.includes(" ")).sort((a, b) => b[1] - a[1]).map(([w]) => w),
      ...suggestKeywords(bestPage.text, 4),
    ].filter((v, i, a) => a.indexOf(v) === i).slice(0, 8);

    drafts.push({
      name: heading && heading.length >= 6 ? heading : meta.name,
      category: meta.category,
      description: description.slice(0, 500),
      keywords: keywords.join(", "),
      link: bestPage.url,
      evidence: hits,
    });
  }
  drafts.sort((a, b) => b.evidence - a.evidence);
  return { pages: pages.map((p) => ({ url: p.url, title: p.title })), drafts, errors };
}
