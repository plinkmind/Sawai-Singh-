// PlinkMind Sales — Opportunity Finder
// Finds public needs and tenders that match your offerings and puts them on the Opportunities page.
// Strong matches become leads in the pipeline automatically.
//
// Sources:
//   • automatic — built from your Offerings: Bing News + Freelancer.com searches (auto.ts)
//   • connected platforms — public listing pages watched for new items: iDEX challenges, tender portals… (web.ts)
//   • your own — Google Alerts / any RSS feed
//   • APIs — any platform's JSON API with your API key (api.ts); keys are stored server-side only
//
// Deploy: supabase functions deploy finder --no-verify-jwt
//         (files: index.ts, feeds.ts, match.ts, auto.ts, web.ts, api.ts, smart.ts, ai.ts)
// Secret: CRON_SECRET (same text used in 006_schedule.sql)
//
// Actions (POST JSON):
//   { action: "run" }                              → sync automatic sources, check all active sources (cron or team member)
//   { action: "sync" }                             → rebuild automatic sources from Offerings (team member)
//   { action: "test", kind, url?, query?, follow? } → preview what a source would find (team member)
//   { action: "import_site", url }                  → read your website and suggest offerings (team member)
//   { action: "save_secret", source_id, secret }    → store / remove an API key for an API source (team member)

import { createClient } from "npm:@supabase/supabase-js@2";
import { fetchFeed, fetchFreelancer, type FoundItem } from "./feeds.ts";
import { extractContacts, scoreItem } from "./match.ts";
import { wantedSources } from "./auto.ts";
import { extractListing, fetchHtml, importSite, pageText, probeUrl } from "./web.ts";
import { fetchApi, type ApiConfig } from "./api.ts";
import { parseFeed } from "./feeds.ts";
import { aiCheck, extractBudget, extractDeadline, extractEmail, pdfLinks, readPdf } from "./smart.ts";
import { loadAIConfig } from "./ai.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";
const MAX_AGE_DAYS = 30;
const FOLLOW_PER_SOURCE = 8; // item pages read per source per run (keeps visits polite)
const PDFS_PER_RUN = 8;       // tender documents read per run
const AI_CHECKS_PER_RUN = 15; // new matches double-checked by the AI per run
const budgetLeft = { pdf: PDFS_PER_RUN, ai: AI_CHECKS_PER_RUN };
const PDF_UA = "Mozilla/5.0 (compatible; PlinkMindBot/1.0; +https://plinkmind.world)";

// Only the scheduler (secret header) or a signed-in team member may call this
async function allowed(req: Request): Promise<boolean> {
  if (CRON_SECRET && req.headers.get("x-cron-secret") === CRON_SECRET) return true;
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  const { data } = await db.auth.getUser(token);
  return !!data?.user;
}

const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
const normTitle = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 200);

// web pages may put session codes in their links, so their items are recognised by site + title
// deno-lint-ignore no-explicit-any
const dedupeKey = (src: any, i: FoundItem) => (src.kind === "webpage" ? `${host(i.url)}|${normTitle(i.title)}` : i.url);

// ───────────── reading one source ─────────────
// search words for an API: the source's own words (comma = separate searches), else one per offering
// deno-lint-ignore no-explicit-any
function apiQueries(src: any, offerings: any[]): string[] {
  const own = String(src.query ?? "").split(",").map((q) => q.trim()).filter(Boolean);
  if (own.length) return own.slice(0, 5);
  if (!String(src.url ?? "").includes("{query}")) return [""];
  const fromOfferings = offerings.map((o) => String(o.keywords ?? "").split(",")[0]?.trim() || String(o.category ?? o.name ?? "").trim());
  return [...new Set(fromOfferings.filter(Boolean))].slice(0, 5);
}

// deno-lint-ignore no-explicit-any
async function readApi(src: any, offerings: any[], secretOverride?: string | null) {
  let secret = secretOverride ?? null;
  if (!secret && src.id && src.id !== "test") {
    const { data } = await db.from("source_secrets").select("secret").eq("source_id", src.id).maybeSingle();
    secret = data?.secret ?? null;
  }
  const all = new Map<string, FoundItem>();
  // deno-lint-ignore no-explicit-any
  let detected: any = null;
  for (const q of apiQueries(src, offerings)) {
    const r = await fetchApi(String(src.url ?? ""), (src.api ?? {}) as ApiConfig, secret, q);
    detected = detected ?? r.detected;
    for (const it of r.items) if (!all.has(it.url)) all.set(it.url, it);
  }
  return { items: [...all.values()], detected };
}

// deno-lint-ignore no-explicit-any
async function fetchSource(src: any, opts: { follow?: boolean; useSeen?: boolean; offerings?: any[] } = {}): Promise<FoundItem[]> {
  if (src.kind === "api") return (await readApi(src, opts.offerings ?? [])).items;
  if (src.kind === "freelancer") {
    if (!src.query?.trim()) throw new Error("Add search words for this Freelancer source");
    return await fetchFreelancer(src.query.trim());
  }
  if (!/^https?:\/\//i.test(src.url ?? "")) throw new Error("Add an address starting with https://");
  if (src.kind === "rss") return await fetchFeed(src.url.trim());

  // webpage: every meaningful link on the listing page is an item
  const items = extractListing(await fetchHtml(src.url.trim()), src.url.trim());
  if (!items.length) throw new Error("No items found on this page (it may load its list with JavaScript)");

  if (opts.follow ?? src.follow) {
    // read the page of each NEW item, so the problem statement / tender text is matched too
    let todo = items;
    if (opts.useSeen !== false) {
      const keys = items.map((i) => `${src.id}|${dedupeKey(src, i)}`);
      const { data: seen } = await db.from("seen_items").select("key").in("key", keys.slice(0, 150));
      const seenSet = new Set((seen ?? []).map((s) => s.key));
      todo = items.filter((i) => !seenSet.has(`${src.id}|${dedupeKey(src, i)}`));
    }
    for (const it of todo.slice(0, FOLLOW_PER_SOURCE)) {
      try {
        if (host(it.url) !== host(src.url) || it.url.includes("#t-")) continue; // table rows have no page of their own
        const html = await fetchHtml(it.url);
        let full = `${it.summary} ${pageText(html)}`;
        // the tender document (PDF) usually has the real details: budget, last date, officer's email
        for (const pdf of pdfLinks(html, it.url).slice(0, 1)) {
          if (budgetLeft.pdf <= 0) break;
          budgetLeft.pdf--;
          try {
            const doc = await readPdf(pdf, PDF_UA);
            if (doc) { full = `${full} ${doc}`; it.doc_read = true; }
          } catch { /* document not readable: keep the page text */ }
        }
        it.contact_email = it.contact_email ?? extractEmail(full);
        it.deadline = it.deadline ?? extractDeadline(full);
        it.budget = it.budget ?? extractBudget(full);
        it.summary = full.slice(0, 2500);
      } catch { /* keep the listing text */ }
    }
  }
  return items;
}

// deno-lint-ignore no-explicit-any
// trust = every item is a real enquiry (e.g. IndiaMART): always kept, at least 90%
function score(items: FoundItem[], offerings: any[], hint: string | null, minScore: number, trust = false) {
  const cutoff = Date.now() - MAX_AGE_DAYS * 86400000;
  return items
    .filter((i) => !i.published_at || new Date(i.published_at).getTime() >= cutoff)
    .map((i) => {
      const m = scoreItem(i.title, i.summary, offerings, hint);
      if (trust) {
        m.offering_id = m.offering_id ?? hint ?? offerings[0]?.id ?? null;
        m.score = Math.max(m.score, 90);
      }
      const c = extractContacts(`${i.title} ${i.summary}`);
      return { ...i, ...m, contact_email: i.contact_email ?? c.email, contact_phone: i.contact_phone ?? c.phone };
    })
    .filter((i) => i.offering_id && i.score >= minScore)
    .sort((a, b) => b.score - a.score);
}

// ───────────── "Save to PlinkMind": a post the team found while browsing ─────────────
// deno-lint-ignore no-explicit-any
async function savePost(body: any) {
  const url = String(body.url ?? "").trim().slice(0, 1000);
  const title = String(body.title ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  const text = String(body.text ?? "").replace(/\s+/g, " ").trim().slice(0, 5000);
  if (!/^https?:\/\//i.test(url)) return { error: "The page address is missing." };

  const { data: existing } = await db.from("opportunities").select("*").eq("dedupe_key", url).maybeSingle();
  if (existing) {
    if (existing.status === "deleted") await db.from("opportunities").update({ status: "new" }).eq("id", existing.id);
    return { opportunity: existing, already: true };
  }
  if (title.length < 3 && text.length < 10) return { error: "Select the post text first, or write what they need." };
  const { offerings, settings } = await loadBasics();
  const item: FoundItem = { url, title: title || text.slice(0, 120), summary: text, published_at: new Date().toISOString() };
  const [s] = score([item], offerings, body.offering_id || null, 0, false);
  const m = s ?? { ...item, offering_id: body.offering_id || offerings[0]?.id || null, score: 0, matched: [], contact_email: null, contact_phone: null };
  const full = `${item.title} ${text}`;
  const row: Record<string, unknown> = {
    source_name: "Saved by you", url, dedupe_key: url, title: item.title, summary: text.slice(0, 1500) || null,
    published_at: item.published_at, offering_id: body.offering_id || m.offering_id || offerings[0]?.id || null,
    match_score: m.score, matched: m.matched ?? [], contact_email: m.contact_email, contact_phone: m.contact_phone,
    deadline: extractDeadline(full), budget: extractBudget(full),
  };
  const ai = settings?.ai_match === false ? null : await loadAIConfig(db).catch(() => null);
  if (ai) {
    try {
      const v = await aiCheck(ai, { title: item.title, summary: text }, offerings, settings?.company_name || "PlinkMind");
      if (v) {
        Object.assign(row, { ai_fit: v.fit, ai_reason: v.reason, ai_checked: true });
        row.deadline = row.deadline ?? v.deadline;
        row.budget = row.budget ?? v.budget;
        if (v.fit === "yes") row.match_score = Math.max(Number(row.match_score), 70);
        if (v.fit === "maybe") row.match_score = Math.max(Number(row.match_score), 50);
      }
    } catch { /* AI not reachable: keyword score only */ }
  }
  const { data, error } = await db.from("opportunities").insert(row).select().single();
  if (error) return { error: error.message };
  return { opportunity: data };
}

// ───────────── "Add any platform": find the best way to read an address ─────────────
// deno-lint-ignore no-explicit-any
async function detectSource(url: string, offerings: any[], minScore: number) {
  if (!/^https?:\/\/[^/]+\.[^/]+/i.test(url)) return { error: "Paste the full address, starting with https://" };
  const p = await probeUrl(url);
  // deno-lint-ignore no-explicit-any
  const result = (kind: string, src: string, name: string, items: FoundItem[], note = "") => {
    const scored = score(items, offerings, null, 0);
    return {
      kind, url: src, name: name.slice(0, 80) || new URL(src).hostname, note,
      total: items.length,
      matching: scored.filter((i) => i.score >= minScore).length,
      preview: scored.slice(0, 6).map((i) => ({ title: i.title, url: i.url, score: i.score })),
      sample: items.slice(0, 4).map((i) => i.title),
    };
  };
  const host = new URL(p.finalUrl).hostname.replace(/^www\./, "");
  const t = p.text.trimStart();

  if (/json/i.test(p.type) || /^[\[{]/.test(t)) {
    try {
      const r = await fetchApi(url, { auth: "none" }, null, "");
      return result("api", url, host, r.items, "This address returns data (an API). Save it as an API source.");
    } catch (e) {
      return { kind: "api", url, name: host, needs_key: true, note: `This is an API (${(e as Error).message}). Use "Connect an API" and add its key.` };
    }
  }
  if (/^(<\?xml[^>]*>\s*)?<(rss|feed|rdf:RDF)\b/i.test(t)) {
    return result("rss", url, cleanTitle(t) || host, parseFeed(p.text));
  }
  // a web page: prefer its own RSS feed when it has one
  const feedHref = p.text.match(/<link[^>]+type=["']application\/(?:rss|atom)\+xml["'][^>]*>/i)?.[0]?.match(/href=["']([^"']+)["']/i)?.[1];
  const pageName = cleanTitle(p.text) || host;
  if (feedHref) {
    try {
      const feedUrl = new URL(feedHref.replace(/&amp;/g, "&"), p.finalUrl).href;
      const items = await fetchFeed(feedUrl);
      if (items.length) return result("rss", feedUrl, pageName, items, "Found this site's own news feed: the most reliable way to watch it.");
    } catch { /* fall back to the page */ }
  }
  const items = extractListing(p.text, p.finalUrl);
  if (!items.length) {
    const login = /<input[^>]+type=["']?password/i.test(p.text);
    return {
      kind: "webpage", url, name: pageName, total: 0, matching: 0, preview: [], sample: [],
      error: login
        ? "This page needs a login, so the app can't read it. Use the platform's API (Connect an API) or a Google Alert instead."
        : `No list found on this page. It may load its list with JavaScript. Try a Google Alert for: site:${host} "your keyword"`,
    };
  }
  return result("webpage", p.finalUrl, pageName, items);
}

const cleanTitle = (html: string) =>
  (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").replace(/&amp;/g, "&").trim();

// ───────────── automatic sources ─────────────
// deno-lint-ignore no-explicit-any
async function syncAutoSources(offerings: any[], enabled: boolean) {
  const { data: existing } = await db.from("opportunity_sources").select("id, auto_key").eq("auto", true);
  const wanted = enabled ? wantedSources(offerings) : [];
  const wantedKeys = new Set(wanted.map((w) => w.auto_key));
  const have = new Set((existing ?? []).map((e) => e.auto_key));

  const toAdd = wanted.filter((w) => !have.has(w.auto_key)).map((w) => ({ ...w, auto: true, active: true }));
  if (toAdd.length) {
    const { error } = await db.from("opportunity_sources").upsert(toAdd, { onConflict: "auto_key", ignoreDuplicates: true });
    if (error) throw error;
  }
  const toRemove = (existing ?? []).filter((e) => !wantedKeys.has(e.auto_key)).map((e) => e.id);
  if (toRemove.length) await db.from("opportunity_sources").delete().in("id", toRemove);
  return { total: wanted.length, added: toAdd.length, removed: toRemove.length };
}

async function loadBasics() {
  const [{ data: offerings }, { data: s }] = await Promise.all([
    db.from("offerings").select("id, name, category, keywords, description, use_cases").eq("active", true),
    db.from("bot_settings").select("*").eq("id", 1).maybeSingle(),
  ]);
  return {
    offerings: offerings ?? [],
    minScore: s?.finder_min_score ?? 35,
    autoOn: s?.auto_sources ?? true,
    // when Autopilot is on, the bot decides who becomes a lead (only people who reply with interest)
    autoLeadScore: s?.autopilot_on ? 0 : s?.auto_lead_score ?? 70,
    settings: s ?? {},
  };
}

// ───────────── strong matches → leads ─────────────
// deno-lint-ignore no-explicit-any
async function autoLeads(rows: any[], offerings: any[], threshold: number) {
  if (!threshold || threshold <= 0) return 0;
  let made = 0;
  for (const r of rows.filter((x) => x.match_score >= threshold && !x.lead_id)) {
    const off = offerings.find((o) => o.id === r.offering_id);
    const { data: lead, error } = await db.from("leads").insert({
      name: r.title.slice(0, 80),
      organization: host(r.url) || r.source_name,
      email: r.contact_email,
      phone: r.contact_phone,
      offering_id: r.offering_id,
      interest: off?.name ?? null,
      requirement: r.title,
      stage: "new",
      source: "finder",
      score: Math.min(80, Math.round(r.match_score * 0.8)),
      notes: `Found automatically (${r.match_score}% match) on ${r.source_name}\n${r.url}`,
    }).select("id").single();
    if (error) { console.error(error); continue; }
    await db.from("opportunities").update({ lead_id: lead.id }).eq("id", r.id);
    made++;
  }
  return made;
}

async function run() {
  const { offerings, minScore, autoOn, autoLeadScore, settings } = await loadBasics();
  budgetLeft.pdf = PDFS_PER_RUN;
  budgetLeft.ai = AI_CHECKS_PER_RUN;
  const ai = settings?.ai_match === false ? null : await loadAIConfig(db).catch(() => null);
  let aiDismissed = 0;
  const sync = await syncAutoSources(offerings, autoOn).catch((e) => ({ error: String(e?.message ?? e) }));
  const { data: allSources } = await db.from("opportunity_sources").select("*").eq("active", true);
  // API sources can be checked less often, to stay inside the API plan's limits
  const sources = (allSources ?? []).filter((x) => {
    const every = Number(x.kind === "api" ? x.api?.every_hours : 0) || 0;
    return !every || !x.last_fetched_at || Date.now() - new Date(x.last_fetched_at).getTime() >= every * 3600000 - 10 * 60000;
  });
  let added = 0;
  let leadsMade = 0;
  const report: { source: string; found: number; saved: number; error?: string }[] = [];

  // check up to 6 sources at the same time
  const list = sources ?? [];
  for (let b = 0; b < list.length; b += 6) {
    await Promise.all(list.slice(b, b + 6).map(async (src) => {
      try {
        const raw = await fetchSource(src, { offerings });
        const items = score(raw, offerings, src.offering_id, minScore, !!src.api?.trust_all);
        let saved = 0;
        if (items.length) {
          // only items not saved before get the extra work (deadline, budget, AI check)
          const keys = items.slice(0, 40).map((i) => dedupeKey(src, i).slice(0, 1000));
          const { data: known } = await db.from("opportunities").select("dedupe_key").in("dedupe_key", keys);
          const knownSet = new Set((known ?? []).map((k) => k.dedupe_key));
          const extra = new Map<string, Record<string, unknown>>();
          for (const i of items.slice(0, 40)) {
            const key = dedupeKey(src, i).slice(0, 1000);
            if (knownSet.has(key)) continue;
            const text = `${i.title} ${i.summary ?? ""}`;
            const e: Record<string, unknown> = {
              deadline: i.deadline ?? extractDeadline(text),
              budget: i.budget ?? extractBudget(text),
              doc_read: !!i.doc_read,
            };
            if (ai && budgetLeft.ai > 0 && i.score >= minScore && !src.api?.trust_all) {
              budgetLeft.ai--;
              try {
                const v = await aiCheck(ai, { title: i.title, summary: i.summary ?? "" }, offerings, settings?.company_name || "PlinkMind");
                if (v) {
                  e.ai_fit = v.fit;
                  e.ai_reason = v.reason;
                  e.ai_checked = true;
                  e.deadline = e.deadline ?? v.deadline;
                  e.budget = e.budget ?? v.budget;
                  if (!i.contact_email && v.email && text.toLowerCase().includes(v.email)) e.contact_email = v.email;
                  if (v.fit === "no") { e.status = "dismissed"; aiDismissed++; }
                  if (v.fit === "maybe") e.match_score = Math.min(i.score, 60);
                  if (v.fit === "yes") e.match_score = Math.min(100, i.score + 10);
                }
              } catch (err) {
                console.error("AI check failed", (err as Error).message);
                budgetLeft.ai = 0; // AI not reachable: skip the rest of this run
              }
            }
            extra.set(key, e);
          }
          const rows = items.slice(0, 40).map((i) => ({
            source_id: src.id,
            source_name: src.name,
            url: i.url.slice(0, 1000),
            dedupe_key: dedupeKey(src, i).slice(0, 1000),
            title: i.title.slice(0, 300),
            summary: i.summary?.slice(0, 1500) || null,
            published_at: i.published_at,
            offering_id: i.offering_id,
            match_score: i.score,
            matched: i.matched,
            contact_email: i.contact_email,
            contact_phone: i.contact_phone,
            budget: i.budget ?? null,
            // every row needs the same fields, or the database fills missing ones with empty values
            status: "new",
            deadline: i.deadline ?? null,
            doc_read: !!i.doc_read,
            ai_fit: null,
            ai_reason: null,
            ai_checked: false,
            ...(extra.get(dedupeKey(src, i).slice(0, 1000)) ?? {}),
          }));
          // the same item is never saved twice (even from two sources)
          const { data, error } = await db.from("opportunities")
            .upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true })
            .select("id, title, url, source_name, offering_id, match_score, contact_email, contact_phone, lead_id, status");
          if (error) throw error;
          const fresh = (data ?? []).filter((r) => r.status !== "dismissed");
          saved = fresh.length;
          leadsMade += await autoLeads(fresh, offerings, autoLeadScore);
        }
        // remember every item looked at on web pages, so their pages aren't read again next time
        if (src.kind === "webpage" && raw.length) {
          await db.from("seen_items").upsert(raw.map((i) => ({ key: `${src.id}|${dedupeKey(src, i)}`.slice(0, 1000) })), { onConflict: "key", ignoreDuplicates: true });
        }
        added += saved;
        await db.from("opportunity_sources").update({ last_fetched_at: new Date().toISOString(), last_found: saved, last_error: null }).eq("id", src.id);
        report.push({ source: src.name, found: items.length, saved });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await db.from("opportunity_sources").update({ last_fetched_at: new Date().toISOString(), last_error: msg.slice(0, 300) }).eq("id", src.id);
        report.push({ source: src.name, found: 0, saved: 0, error: msg });
      }
    }));
  }

  if (added > 0) {
    await db.from("alerts").insert({
      kind: "info",
      title: `${added} new ${added === 1 ? "opportunity" : "opportunities"} found${leadsMade ? `, ${leadsMade} added to Leads` : ""}${aiDismissed ? ` (AI removed ${aiDismissed} that didn't fit)` : ""}`,
      body: "Open Opportunities to review and contact them.",
      link: "/opportunities",
    });
  }
  return { added, leads: leadsMade, ai_dismissed: aiDismissed, ai_used: !!ai, report, sync };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!(await allowed(req))) return json({ error: "not allowed" }, 401);

  try {
    const body = await req.json().catch(() => ({}));
    if (body?.action === "run") return json(await run());

    if (body?.action === "sync") {
      const { offerings, autoOn } = await loadBasics();
      return json(await syncAutoSources(offerings, autoOn));
    }

    if (body?.action === "test") {
      const { offerings, minScore } = await loadBasics();
      const src = { id: body.source_id || "test", kind: body.kind, url: body.url, query: body.query, follow: !!body.follow, api: body.api ?? {} };
      let items: FoundItem[];
      // deno-lint-ignore no-explicit-any
      let detected: any = null;
      if (body.kind === "api") {
        const r = await readApi(src, offerings, typeof body.secret === "string" && body.secret ? body.secret : null);
        items = r.items;
        detected = r.detected;
      } else {
        items = await fetchSource(src, { useSeen: false, follow: !!body.follow, offerings });
      }
      const scored = score(items, offerings, body.offering_id ?? null, 0, !!body.api?.trust_all);
      return json({
        total: items.length,
        matching: scored.filter((i) => i.score >= minScore).length,
        detected,
        preview: scored.slice(0, 10).map((i) => ({ title: i.title, url: i.url, score: i.score, matched: i.matched })),
        unmatched: items.length && !scored.length ? items.slice(0, 5).map((i) => i.title) : [],
      });
    }

    // "Save to PlinkMind" button: a post you found yourself (LinkedIn, Facebook, any site)
    if (body?.action === "save_post") {
      return json(await savePost(body));
    }

    // "Add any platform": paste any address, the finder works out how to read it
    if (body?.action === "detect") {
      const { offerings, minScore } = await loadBasics();
      return json(await detectSource(String(body.url ?? "").trim(), offerings, minScore));
    }

    if (body?.action === "save_secret") {
      const { data: src } = await db.from("opportunity_sources").select("id, api").eq("id", body.source_id).maybeSingle();
      if (!src) return json({ error: "Source not found" }, 404);
      const secret = typeof body.secret === "string" ? body.secret.trim() : "";
      if (secret) {
        if (secret.length > 4000) return json({ error: "Key is too long" }, 400);
        await db.from("source_secrets").upsert({ source_id: src.id, secret, updated_at: new Date().toISOString() });
      } else {
        await db.from("source_secrets").delete().eq("source_id", src.id);
      }
      await db.from("opportunity_sources").update({ api: { ...(src.api ?? {}), has_key: !!secret } }).eq("id", src.id);
      return json({ ok: true, has_key: !!secret });
    }

    if (body?.action === "import_site") {
      if (typeof body.url !== "string" || body.url.length < 4) return json({ error: "Enter your website address" }, 400);
      return json(await importSite(body.url.trim()));
    }
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : "server error" }, 500);
  }
});
