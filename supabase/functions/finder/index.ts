// PlinkMind Sales — Opportunity Finder
// Finds public needs and tenders that match your offerings and puts them on the Opportunities page.
// Strong matches become leads in the pipeline automatically.
//
// How it works (two separate steps):
//   1. DISCOVERY  — every source is searched for people asking to buy what you sell. Every relevant
//                   match is saved, with or without contact details.
//   2. ENRICHMENT — opportunities saved without a contact are looked at again, a few per run, to find
//                   the buyer's official email or phone (enrich.ts).
//
// Sources:
//   • automatic — buying-intent searches built from your Offerings and target market: Bing News,
//     Freelancer.com and, with the optional Serper key, the open web (auto.ts, intent.ts). No city needed.
//   • connected platforms — public listing pages watched for new items: iDEX challenges, tender portals… (web.ts)
//   • your own — Google Alerts / any RSS feed
//   • APIs — any platform's JSON API with your API key (api.ts); keys are stored server-side only
//   • organisations — Find clients searches: OpenStreetMap (free), Google Maps, Serper, Apollo (prospects.ts)
//
// Contact rule (bot_settings.require_contact): applies to ORGANISATION lists only (Find clients, imports).
// An organisation without an email or phone is not worth keeping. A tender or a request to buy always is:
// those are saved first and their contact is looked up afterwards.
//
// Deploy: supabase functions deploy finder --no-verify-jwt
//         (files: index.ts, feeds.ts, match.ts, auto.ts, intent.ts, enrich.ts, web.ts, api.ts, smart.ts, ai.ts, prospects.ts,
//          security.ts, tenant.ts, tasks.ts)
// Secret: CRON_SECRET (the same text given to plinkmind_schedule(), 030_schedule_setup.sql)
//
// Actions (POST JSON):
//   { action: "run" }                              → sync automatic sources, check all active sources (cron or team member)
//   { action: "sync" }                             → rebuild automatic sources from Offerings (team member)
//   { action: "enrich", opportunity_id? }          → look for contacts now: one opportunity, or the next few waiting (team member)
//   { action: "test", kind, url?, query?, follow? } → preview what a source would find (team member)
//   { action: "import_site", url }                  → read your website and suggest offerings (team member)
//   { action: "save_secret", source_id, secret }    → store / remove an API key for an API source (team member)

import { createClient } from "npm:@supabase/supabase-js@2";
import { ADMIN_ONLY, isCronRequest, teamUser, withCors } from "./security.ts";
import { isUuid, orgScratch, runAsOrg, runForOrgs, tenantClient } from "./tenant.ts";
import { runAgentTask, taskBeat, type TaskHandler } from "./tasks.ts";
import { fetchFeed, fetchFreelancer, type FoundItem } from "./feeds.ts";
import { extractContacts, hasBuyingIntent, scoreItem } from "./match.ts";
import { wantedSources } from "./auto.ts";
import { googleCountry, intentOf, type Market, marketLabel, marketOf, serperSearch } from "./intent.ts";
import { enrichOne, enrichPending } from "./enrich.ts";
import { extractListing, fetchHtml, importSite, pageText, probeUrl } from "./web.ts";
import { fetchApi, type ApiConfig } from "./api.ts";
import { parseFeed } from "./feeds.ts";
import { aiCheck, closedAlready, extractBudget, extractDeadline, extractEmail, pdfLinks, readPdf } from "./smart.ts";
import { loadAIConfig } from "./ai.ts";
import { directoryById, directoryNames, ownWebsite } from "./directories.ts";
import { searchKey, wantedSearches } from "./autosearch.ts";
import { type Deadline, deadline } from "./deadline.ts";
import { apolloEmail, apolloSearch, buildProspect, checkEmail, domainOf, googlePlaces, hasUsableContact, isSendable, osmPlaces, type Prospect, serperPlaces } from "./prospects.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

// "db" keeps every query inside the organisation of the current request (see tenant.ts)
const plain = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const db = tenantClient(plain);
const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";
const MAX_AGE_DAYS = 30;
const FOLLOW_PER_SOURCE = 8; // item pages read per source per run (keeps visits polite)
const PDFS_PER_RUN = 3;       // tender documents read per run (the heaviest step: memory and CPU)
const AI_SHARE = 0.7; // on the shared AI, searching may use 70% of the day's limit; the rest is kept for chats and replies
const AI_CHECKS_PER_RUN = 45; // AI calls per run: checking new items, and naming the buyer during enrichment
const CANDIDATES_PER_SOURCE = 15; // only the best items of each source are checked and saved
// Without an AI verdict an item is saved only when the keywords alone are this sure
const SURE_WITHOUT_AI = 80;
// Each run is ONE request: on Supabase's Free plan that is 2 s of CPU (and 150 s) for everything in it.
// Runs are small and frequent instead of big and hourly (Opportunity Finder every 20 min, Web Scout every 30).
const SOURCES_PER_RUN = 8;    // sources read per run, the ones waiting longest first (the rest next run)
const SITES_PER_RUN = 8;      // organisation websites read per organisation-search run (the rest next run)
const HOUR = 3600000;
// per organisation and run (never shared between two organisations running at the same time)
const budget = () => orgScratch("finder-budget", () => ({ pdf: PDFS_PER_RUN, ai: AI_CHECKS_PER_RUN }));
// this run's clock (deadline.ts): every slow step checks it before starting, so the run reports before Supabase stops it
const clock = () => orgScratch<{ dl: Deadline }>("finder-clock", () => ({ dl: deadline() })).dl;
const PDF_UA = "Mozilla/5.0 (compatible; PlinkMindBot/1.0; +https://plinkmind.world)";

// Only the scheduler (secret header) or an active team member may call this
async function caller(req: Request): Promise<{ cron: boolean; role: "admin" | "rep"; org_id: string | null } | null> {
  if (isCronRequest(req, CRON_SECRET)) return { cron: true, role: "admin", org_id: null };
  const u = await teamUser(db, req);
  return u ? { cron: false, role: u.role, org_id: u.org_id } : null;
}
// changes to setup that only an admin may make
const ADMIN_ACTIONS = new Set(["save_secret", "import_site"]);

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
  // the search words can go in the address or, for POST APIs, in the body
  if (!`${src.url ?? ""} ${src.api?.body ?? ""}`.includes("{query}")) return [""];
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
async function fetchSource(src: any, opts: { follow?: boolean; useSeen?: boolean; offerings?: any[]; market?: Market; serperKey?: string | null } = {}): Promise<FoundItem[]> {
  if (src.kind === "api") return (await readApi(src, opts.offerings ?? [])).items;
  if (src.kind === "websearch") {
    if (!src.query?.trim()) throw new Error("This web search has no search words");
    const key = opts.serperKey ?? (await db.from("app_secrets").select("secret").eq("name", "serper_key").maybeSingle()).data?.secret ?? null;
    if (!key) throw new Error("Web search needs the Serper key (Automation → Sources → Automatic searches). News and tender searches work without it.");
    return await serperSearch(key, src.query.trim(), opts.market ? googleCountry(opts.market) : null);
  }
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
      if (!clock().enough(40000)) break; // no time to read more pages: the listing text is used
      try {
        if (host(it.url) !== host(src.url) || it.url.includes("#t-")) continue; // table rows have no page of their own
        const html = await fetchHtml(it.url);
        let full = `${it.summary} ${pageText(html)}`;
        // the tender document (PDF) usually has the real details: budget, last date, officer's email
        for (const pdf of pdfLinks(html, it.url).slice(0, 1)) {
          if (budget().pdf <= 0 || !clock().enough(45000)) break;
          budget().pdf--;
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

// Every recent item with its keyword score, best offering and any contact written in it. Nothing is dropped here.
// trust = every item is a real enquiry (e.g. IndiaMART): always kept, at least 90%
// deno-lint-ignore no-explicit-any
function scoreAll(items: FoundItem[], offerings: any[], hint: string | null, trust = false) {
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
    });
}

// the keyword matches: an offering was recognised and the score is high enough
// deno-lint-ignore no-explicit-any
function score(items: FoundItem[], offerings: any[], hint: string | null, minScore: number, trust = false) {
  return scoreAll(items, offerings, hint, trust)
    .filter((i) => i.offering_id && i.score >= minScore)
    .sort((a, b) => b.score - a.score);
}

// tenders and RFPs before general requests, then by score: the AI budget and the save limit go to these first
const INTENT_RANK: Record<string, number> = { tender: 3, rfp: 3, request: 2 };
const intentRank = (i: { title: string; summary?: string }) => INTENT_RANK[intentOf(`${i.title} ${i.summary ?? ""}`) ?? ""] ?? 0;

// does this install have the columns of 025_discovery.sql? (checked once per run, so an
// app updated before its database still saves what it finds)
async function hasDiscoveryColumns(): Promise<boolean> {
  const box = orgScratch<{ v: boolean | null }>("finder-025", () => ({ v: null }));
  if (box.v === null) box.v = !(await db.from("opportunities").select("contact_status, intent").limit(1)).error;
  return box.v;
}

// ───────────── Client Finder: verified organisations (Google Maps → own website → Hunter.io) ─────────────
const monthKey = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);

type Found = Prospect & { dedupe: string; contact_name?: string | null; contact_title?: string | null; org_override?: string | null };

// deno-lint-ignore no-explicit-any
function prospectRow(r: Found, o: { label: string; title: string; summary: string; offering_id: any; auto: boolean; search_id: any; matched: string }) {
  return {
    source_name: o.label.slice(0, 200),
    url: (r.website || `https://${r.domain}`).slice(0, 1000),
    dedupe_key: r.dedupe.slice(0, 1000),
    title: o.title.slice(0, 300),
    summary: o.summary.slice(0, 1500),
    published_at: new Date(Date.now()).toISOString(),
    offering_id: o.offering_id ?? null,
    match_score: 70,
    matched: [o.matched.slice(0, 60)],
    contact_email: r.email && r.email_status !== "invalid" ? r.email : null,
    contact_phone: r.phone ?? null,
    budget: null,
    status: "new",
    deadline: null,
    doc_read: false,
    ai_fit: null,
    ai_reason: null,
    ai_checked: false,
    kind: "prospect",
    email_status: r.email ? r.email_status : null,
    email_source: r.email ? r.email_source : null,
    auto_contact: o.auto,
    place_id: r.place_id || null,
    org_name: (r.org_override || r.name).slice(0, 200),
    search_id: o.search_id ?? null,
    contact_name: r.contact_name ?? null,
    contact_title: r.contact_title ?? null,
  };
}

// deno-lint-ignore no-explicit-any
async function creditsState(settings: any, field: "hunter" | "apollo") {
  const used = settings?.[`${field}_used`]?.month === monthKey() ? Number(settings[`${field}_used`].credits) || 0 : 0;
  const left = { credits: Math.max(0, Number(settings?.[`${field}_credit_limit`] ?? 50) - used) };
  const start = left.credits;
  const save = async () => {
    if (left.credits !== start) await db.from("bot_settings").update({ [`${field}_used`]: { month: monthKey(), credits: used + (start - left.credits) } }).eq("id", 1);
  };
  return { left, start, save };
}

// deno-lint-ignore no-explicit-any
async function runProspectSearch(search: any, dl: Deadline = deadline()) {
  let partial = false; // stopped early to stay inside the time limit; the rest comes next run
  const { data: settings } = await db.from("bot_settings").select("*").eq("id", 1).maybeSingle();
  const { data: keys } = await db.from("app_secrets").select("name, secret").in("name", ["google_places_key", "hunter_key", "serper_key", "apollo_key"]);
  const key = (n: string) => keys?.find((k) => k.name === n)?.secret ?? null;
  const hunterKey = key("hunter_key");
  const hunter = await creditsState(settings, "hunter");
  const provider = String(search.provider || "google");
  const text = [search.query, search.city && `in ${search.city}`].filter(Boolean).join(" ");
  let found = 0;
  let fresh = 0;
  const results: Found[] = [];
  let apolloUsed = 0;
  let apolloLeft: number | null = null;
  let noSite = 0;

  if (provider === "apollo") {
    const apolloKey = key("apollo_key");
    if (!apolloKey) throw new Error("Add your Apollo.io API key in Automation → Organisation lists → Keys.");
    const titles = String(search.titles ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    if (!titles.length) throw new Error("Add the job titles to look for, e.g. Principal, Director.");
    const apollo = await creditsState(settings, "apollo");
    const people = await apolloSearch(apolloKey, { titles, location: search.city, keywords: search.keywords || search.query, max: Math.min(60, Number(search.max_results) || 20) });
    found = people.length;
    const keysWanted = people.map((p) => `apollo:${p.id}`);
    const { data: known } = keysWanted.length ? await db.from("opportunities").select("dedupe_key").in("dedupe_key", keysWanted) : { data: [] };
    const knownSet = new Set((known ?? []).map((k) => k.dedupe_key));
    const todo = people.filter((p) => !knownSet.has(`apollo:${p.id}`));
    fresh = todo.length;
    for (const p of todo) {
      if (apollo.left.credits < 1) break;
      if (!dl.enough(15000)) { partial = true; break; }
      try {
        const m = await apolloEmail(apolloKey, p.id);
        apollo.left.credits -= 1;
        let status: Prospect["email_status"] = null;
        if (m.email) status = m.status === "verified" ? "verified" : await checkEmail(m.email, { hunterKey, hunterLeft: hunter.left, trusted: false });
        const website = m.website || (p.domain ? `https://${p.domain}` : "");
        results.push({
          place_id: "", website, domain: p.domain || domainOf(website), name: p.org, description: `${p.title} at ${p.org}.`,
          email: m.email, email_source: m.email ? "apollo" : null, email_status: status, phone: null,
          dedupe: `apollo:${p.id}`, contact_name: m.name || p.first_name, contact_title: p.title,
        });
      } catch (e) {
        if (!results.length) throw e;
        break;
      }
    }
    await apollo.save();
    apolloUsed = apollo.start - apollo.left.credits;
    apolloLeft = apollo.left.credits;
  } else if (provider === "osm") {
    // OpenStreetMap: free, no key. Contacts come from the map listing or the organisation's own website.
    const orgs = await osmPlaces(String(search.query ?? ""), String(search.city ?? ""), Math.min(60, Number(search.max_results) || 20) * 2);
    found = orgs.length;
    const ids = orgs.map((o) => `osm:${o.id}`);
    const { data: known } = ids.length ? await db.from("opportunities").select("dedupe_key").in("dedupe_key", ids) : { data: [] };
    const knownSet = new Set((known ?? []).map((k) => k.dedupe_key));
    const todo = orgs.filter((o) => !knownSet.has(`osm:${o.id}`)).slice(0, Math.min(60, Number(search.max_results) || 20));
    fresh = todo.length;
    let siteReads = 0;
    for (let i = 0; i < todo.length; i += 4) {
      if (!dl.enough(15000) || i >= SITES_PER_RUN * 2) { partial = true; break; }
      await Promise.all(todo.slice(i, i + 4).map(async (o) => {
        let email = o.email;
        let source: Prospect["email_source"] = email ? "website" : null;
        let phone = o.phone;
        let description = `${o.kind.replace(/s$/, "")} in ${o.city ?? search.city}.`;
        // no email on the map → read their own website's contact page (max 15 per search)
        // (stop reading websites after ~90 s, so the whole run stays inside Supabase's time limit)
        if (!email && o.website && siteReads < SITES_PER_RUN && dl.enough(30000)) {
          siteReads++;
          const p = await buildProspect({ place_id: "", website: o.website }, { hunterKey, hunterLeft: hunter.left }).catch(() => null);
          if (p?.email) { email = p.email; source = p.email_source; }
          phone = phone || p?.phone || null;
          if (p?.description) description = p.description;
        }
        // published on the map or on their own site = public business contact
        const status = email ? await checkEmail(email, { hunterKey, hunterLeft: hunter.left, trusted: true }) : null;
        results.push({
          place_id: "", website: o.website ?? "", domain: o.website ? domainOf(o.website) : (email?.split("@")[1] ?? ""), name: o.name, description,
          email, email_source: source, email_status: status, phone, dedupe: `osm:${o.id}`,
        });
      }));
    }
  } else if (provider === "directory") {
    // Business directories: names from Google's index of the directory → each business's own website → contacts
    const d = directoryById(search.directory);
    if (!d) throw new Error("Choose which business directory to search.");
    const k = key("serper_key");
    if (!k) throw new Error("Directory searches go through Google via Serper. Add your free Serper API key in Automation → Organisation lists → Keys.");
    const max = Math.min(30, Number(search.max_results) || 20);
    const names = await directoryNames(k, d, String(search.query ?? ""), String(search.city ?? ""), max);
    found = names.length;
    // (stops looking up websites after ~100 s so the run stays inside Supabase's time limit; the rest come next run)
    for (let i = 0; i < names.length; i += 4) {
      if (!dl.enough(30000) || i >= SITES_PER_RUN) { partial = true; break; }
      await Promise.all(names.slice(i, i + 4).map(async (n) => {
        const website = await ownWebsite(k, n.name, String(search.city ?? ""), d.gl).catch(() => null);
        if (!website) { noSite++; return; }
        const dedupe = `site:${domainOf(website)}`;
        const { data: known } = await db.from("opportunities").select("id").eq("dedupe_key", dedupe).maybeSingle();
        if (known) return;
        fresh++;
        const p = await buildProspect({ place_id: "", website }, { hunterKey, hunterLeft: hunter.left }).catch(() => null);
        if (p && !p.note) results.push({ ...p, org_override: n.name, dedupe });
      }));
    }
  } else {
    let places;
    if (provider === "serper") {
      const k = key("serper_key");
      if (!k) throw new Error("Add your Serper API key in Automation → Organisation lists → Keys.");
      places = await serperPlaces(k, text, Math.min(60, Number(search.max_results) || 20), String(search.country || "in"));
    } else {
      const k = key("google_places_key");
      if (!k) throw new Error("Add your Google Places API key in Automation → Organisation lists → Keys.");
      places = await googlePlaces(k, text, Math.min(60, Number(search.max_results) || 20), String(search.country || "in"));
    }
    found = places.length;
    // organisations already found before are skipped (by place ID)
    const ids = places.map((p) => `gplace:${p.place_id}`);
    const { data: known } = ids.length ? await db.from("opportunities").select("dedupe_key").in("dedupe_key", ids) : { data: [] };
    const knownSet = new Set((known ?? []).map((k) => k.dedupe_key));
    const todo = places.filter((p) => !knownSet.has(`gplace:${p.place_id}`));
    fresh = todo.length;
    for (let i = 0; i < todo.length; i += 4) {
      if (!dl.enough(30000) || i >= SITES_PER_RUN) { partial = true; break; }
      const batch = await Promise.all(todo.slice(i, i + 4).map((p) => buildProspect(p, { hunterKey, hunterLeft: hunter.left }).catch(() => null)));
      // a website we couldn't read (blocked / down) gives nothing worth saving
      for (const r of batch) if (r && r.name && !r.note) results.push({ ...r, dedupe: `gplace:${r.place_id}` });
    }
  }
  await hunter.save();

  // the contact rule (organisation lists only): an organisation with no working email or phone is not saved
  const requireContact = settings?.require_contact !== false;
  const kept = requireContact ? results.filter(hasUsableContact) : results;
  const noContact = results.length - kept.length;

  const providerName = provider === "serper" ? "Maps (Serper)" : provider === "osm" ? "OpenStreetMap" : provider === "directory" ? (directoryById(search.directory)?.name ?? "Directory") : "Google Maps";
  const label = provider === "apollo"
    ? `Apollo · ${search.titles}${search.city ? ` · ${search.city}` : ""}`
    : `${providerName} · ${search.query}${search.city ? ` · ${search.city}` : ""}`;
  const rows = kept.map((r) => prospectRow(r, {
    label,
    title: `${r.org_override || r.name}${search.city ? ` — ${search.city}` : ""}`,
    summary: [r.description, provider === "apollo" ? `Contact: ${r.contact_name ?? ""}${r.contact_title ? `, ${r.contact_title}` : ""}.` : `Found by searching "${text}"${provider === "osm" ? " on OpenStreetMap" : provider === "directory" ? ` (listed on ${directoryById(search.directory)?.name ?? "a directory"}; contacts from their own website)` : ""}.`, r.phone && `Phone: ${r.phone}`].filter(Boolean).join(" "),
    offering_id: search.offering_id, auto: search.auto_email !== false, search_id: search.id, matched: String(search.query || search.titles || ""),
  }));
  let saved = 0;
  if (rows.length) {
    const { data, error } = await db.from("opportunities").upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("id");
    if (error) throw error;
    saved = data?.length ?? 0;
  }
  return {
    partial, found, new: fresh, saved, verified: kept.filter((r) => isSendable(r.email_status)).length, no_contact: noContact,
    no_website: provider === "apollo" || provider === "osm" ? 0 : provider === "directory" ? noSite : fresh - results.length,
    hunter_credits_used: Math.round((hunter.start - hunter.left.credits) * 10) / 10,
    hunter_credits_left: hunterKey ? Math.round(hunter.left.credits * 10) / 10 : null,
    apollo_credits_used: apolloUsed, apollo_credits_left: apolloLeft,
    preview: kept.slice(0, 10).map((r) => ({ name: r.name, website: r.website, email: r.email, email_status: r.email_status, email_source: r.email_source, phone: r.phone, contact: [r.contact_name, r.contact_title].filter(Boolean).join(", ") || null })),
  };
}

// ───────────── Import a list (CSV from Sales Navigator, an event, Apollo export…) → checked prospects ─────────────
// deno-lint-ignore no-explicit-any
async function importList(body: any) {
  const list = Array.isArray(body.rows) ? body.rows.slice(0, 500) : [];
  if (!list.length) return { error: "The file has no rows." };
  const { data: settings } = await db.from("bot_settings").select("*").eq("id", 1).maybeSingle();
  const { data: hk } = await db.from("app_secrets").select("secret").eq("name", "hunter_key").maybeSingle();
  const hunterKey = hk?.secret ?? null;
  const hunter = await creditsState(settings, "hunter");
  const label = `Imported · ${String(body.label || "list").slice(0, 80)}`;
  const str = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

  const prepared = list.map((r: any) => {
    const email = str(r.email, 120).toLowerCase();
    let website = str(r.website, 300);
    if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
    const domain = website ? domainOf(website) : email.split("@")[1] ?? "";
    return { email, website, domain, org: str(r.organization || r.company, 150), name: str(r.name, 100), title: str(r.title, 100), phone: str(r.phone, 30), city: str(r.city, 60) };
  }).filter((r: any) => r.email || r.website);

  const keysWanted = prepared.map((r: any) => `import:${r.email || r.domain}`);
  const { data: known } = keysWanted.length ? await db.from("opportunities").select("dedupe_key").in("dedupe_key", keysWanted) : { data: [] };
  const knownSet = new Set((known ?? []).map((k) => k.dedupe_key));
  const todo = prepared.filter((r: any) => !knownSet.has(`import:${r.email || r.domain}`));

  const results: Found[] = [];
  let siteReads = 0;
  for (let i = 0; i < todo.length; i += 6) {
    await Promise.all(todo.slice(i, i + 6).map(async (r: any) => {
      let email = r.email || null;
      let source: Prospect["email_source"] = email ? "website" : null;
      let name = r.org;
      let phone = r.phone || null;
      // no email in the file, but a website → read their contact page (max 60 per import)
      if (!email && r.website && siteReads < 60) {
        siteReads++;
        const p = await buildProspect({ place_id: "", website: r.website }, { hunterKey, hunterLeft: hunter.left }).catch(() => null);
        if (p?.email) { email = p.email; source = p.email_source; }
        name = name || p?.name || r.domain;
        phone = phone || p?.phone || null;
      }
      // trusted only when the email is on the organisation's own website domain (not just any Gmail in the file)
      const sameDomain = !!email && !!r.website && email.endsWith(`@${domainOf(r.website)}`);
      const status = email ? await checkEmail(email, { hunterKey, hunterLeft: hunter.left, trusted: sameDomain || source === "website" && !r.email }) : null;
      results.push({
        place_id: "", website: r.website, domain: r.domain, name: name || r.domain || email?.split("@")[1] || "Organisation",
        description: [r.title && r.name ? `${r.name}, ${r.title}.` : "", r.city].filter(Boolean).join(" "),
        email, email_source: source, email_status: status, phone, dedupe: `import:${r.email || r.domain}`,
        contact_name: r.name || null, contact_title: r.title || null,
      });
    }));
  }
  await hunter.save();
  const kept = settings?.require_contact !== false ? results.filter(hasUsableContact) : results;
  const rows = kept.map((r) => prospectRow(r, {
    label, title: r.name, summary: `${r.description} Imported from "${String(body.label || "list")}".`.trim(),
    offering_id: body.offering_id || null, auto: body.auto_email !== false, search_id: null, matched: "imported list",
  }));
  let saved = 0;
  if (rows.length) {
    const { data, error } = await db.from("opportunities").upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("id");
    if (error) return { error: error.message };
    saved = data?.length ?? 0;
  }
  return {
    rows: list.length, skipped_known: prepared.length - todo.length, saved,
    verified: results.filter((r) => r.email_status === "verified").length,
    checked: results.filter((r) => r.email_status === "domain_ok").length,
    not_verified: results.filter((r) => r.email_status === "risky").length,
    invalid: results.filter((r) => r.email_status === "invalid").length,
    no_email: results.filter((r) => !r.email).length,
    no_contact: results.length - kept.length,
  };
}

// deno-lint-ignore no-explicit-any
async function runSearchAndRecord(search: any, dl: Deadline = deadline()) {
  const everyMs = (Number(search.every_days) || 7) * 86400000;
  try {
    const r = await runProspectSearch(search, dl);
    // stopped early for time: due again within the hour (the ones already done are skipped then)
    const ranAt = r.partial ? new Date(Date.now() - everyMs + 3600000) : new Date();
    if (search.id) await db.from("prospect_searches").update({ last_run_at: ranAt.toISOString(), last_found: r.saved, last_error: null }).eq("id", search.id);
    if (r.saved) {
      await db.from("alerts").insert({
        kind: "info",
        title: `Client Finder: ${r.saved} new ${r.saved === 1 ? "contact" : "contacts"} for "${search.query || search.titles}${search.city ? ` in ${search.city}` : ""}", ${r.verified} with a verified email`,
        body: search.auto_email !== false ? "Autopilot will email the verified ones." : "Review them in Opportunities.", link: "/opportunities",
      });
    }
    return r;
  } catch (e) {
    const msg = (e as Error).message;
    // A failed search must not wait its full interval (7 days) for the next try.
    // It is dated so that it is due again in about an hour; searches that have never
    // run still go first, so one failing search can't hold up the others.
    const retryAt = new Date(Date.now() - everyMs + 2 * 3600000).toISOString();
    if (search.id) await db.from("prospect_searches").update({ last_run_at: retryAt, last_error: msg.slice(0, 300) }).eq("id", search.id);
    return { error: msg };
  }
}

// Due organisation searches for this run: the ones waiting longest first, as many as fit in the
// time left (up to 3; a new one starts only with at least 60 s left). A failing one doesn't stop the others.
async function dueProspectSearch(dl: Deadline = deadline()) {
  const { data } = await db.from("prospect_searches").select("*").eq("active", true).order("last_run_at", { ascending: true, nullsFirst: true }).limit(20);
  const due = (data ?? []).filter((x) => !x.last_run_at || Date.now() - new Date(x.last_run_at).getTime() >= (Number(x.every_days) || 7) * 86400000 - 3600000);
  if (!due.length) return null;
  const total = { searches: 0, found: 0, saved: 0, verified: 0, no_contact: 0 };
  const names: string[] = [];
  let lastError: string | null = null;
  // one search per run: each run is one request, with 2 s of CPU on Supabase's Free plan
  for (const s of due.slice(0, 1)) {
    if (!dl.enough(60000)) break;
    const name = `${s.query || s.titles}${s.city ? ` in ${s.city}` : ""}`;
    await taskBeat(name);
    // Marked BEFORE running (due again in 6 hours): if Supabase stops the worker during this search,
    // the next run goes on with the next search instead of dying on the same one again.
    const everyMs = (Number(s.every_days) || 7) * 86400000;
    await db.from("prospect_searches").update({
      last_run_at: new Date(Date.now() - everyMs + 6 * 3600000).toISOString(),
      last_error: "The last run of this search didn't finish (Supabase stopped the worker). Tried again later.",
    }).eq("id", s.id);
    // deno-lint-ignore no-explicit-any
    const r = await runSearchAndRecord(s, dl) as any;
    if (r.error) { lastError = `${name}: ${r.error}`; continue; }
    total.searches++;
    names.push(name);
    total.found += r.found ?? 0;
    total.saved += r.saved ?? 0;
    total.verified += r.verified ?? 0;
    total.no_contact += r.no_contact ?? 0;
  }
  if (!total.searches) return { search: "", error: lastError ?? "no search could run" };
  return { search: names.join("; "), ...total, problem: lastError };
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
  if (await hasDiscoveryColumns()) Object.assign(row, { contact_status: m.contact_email || m.contact_phone ? "found" : "pending", intent: intentOf(full) });
  const ai = settings?.ai_match === false ? null : await loadAIConfig(db, AI_SHARE).catch(() => null);
  if (ai) {
    try {
      const v = await aiCheck(ai, { title: item.title, summary: text }, offerings, settings?.company_name || "our company", marketLabel(marketOf(settings)));
      if (v) {
        Object.assign(row, { ai_fit: v.fit, ai_reason: v.reason, ai_checked: true });
        row.deadline = row.deadline ?? v.deadline;
        row.budget = row.budget ?? v.budget;
        if (v.fit === "yes") row.match_score = Math.max(Number(row.match_score), 70);
        if (v.fit === "maybe") row.match_score = Math.max(Number(row.match_score), 50);
        if (!body.offering_id && v.offering_id && v.fit !== "no") row.offering_id = v.offering_id;
        if (v.buyer) row.org_name = v.buyer;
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
async function syncAutoSources(offerings: any[], enabled: boolean, market: Market, web: boolean) {
  const { data: existing } = await db.from("opportunity_sources").select("id, auto_key").eq("auto", true);
  // open-web searches need the kind added by 025_discovery.sql
  const wanted = enabled ? wantedSources(offerings, market, { web: web && await hasDiscoveryColumns() }) : [];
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

// ───────────── automatic organisation searches (from the offerings, like the sources above) ─────────────
// deno-lint-ignore no-explicit-any
async function syncAutoSearches(offerings: any[], enabled: boolean, market: Market, settings: any) {
  // needs the directory / country columns (028_directories.sql)
  const probe = await db.from("prospect_searches").select("id, directory, country").limit(1);
  if (probe.error) return { skipped: "Run supabase/migrations/028_directories.sql to build organisation searches from your offerings." };
  const on = enabled && settings?.auto_org_searches !== false;
  const [{ data: keys }, { data: icp }, { data: existing }] = await Promise.all([
    db.from("app_secrets").select("name").in("name", ["serper_key", "google_places_key", "apollo_key"]),
    db.from("ideal_customer_profiles").select("decision_makers").limit(1).maybeSingle(),
    db.from("prospect_searches").select("id, provider, directory, query, city, country, titles, offering_id").eq("auto", true),
  ]);
  const has = (n: string) => !!keys?.some((k) => k.name === n);
  const dm = Array.isArray(icp?.decision_makers) ? icp.decision_makers.map(String).filter(Boolean) : [];
  const plan = on
    ? wantedSearches(offerings, market, { serper: has("serper_key"), google: has("google_places_key"), apollo: has("apollo_key"), decisionMakers: dm, autoEmail: settings?.autopilot_on !== false })
    : { searches: [], note: null };
  const wantedKeys = new Set(plan.searches.map((s) => searchKey(s)));
  const haveKeys = new Set((existing ?? []).map((e) => searchKey(e)));
  const toAdd = plan.searches.filter((s) => !haveKeys.has(searchKey(s)));
  if (toAdd.length) {
    const { error } = await db.from("prospect_searches").insert(toAdd);
    if (error) throw error;
  }
  const toRemove = (existing ?? []).filter((e) => !wantedKeys.has(searchKey(e))).map((e) => e.id);
  if (toRemove.length) await db.from("prospect_searches").delete().in("id", toRemove);
  return { total: plan.searches.length, added: toAdd.length, removed: toRemove.length, note: plan.note };
}

async function loadBasics() {
  const [{ data: offerings }, { data: s }] = await Promise.all([
    db.from("offerings").select("id, name, category, keywords, description, use_cases, target_customers").eq("active", true),
    db.from("bot_settings").select("*").eq("id", 1).maybeSingle(),
  ]);
  return {
    market: marketOf(s ?? {}),
    offerings: offerings ?? [],
    minScore: Math.max(40, Number(s?.finder_min_score ?? 55)),
    autoOn: s?.auto_sources ?? true,
    // when Autopilot is on, the bot decides who becomes a lead (only people who reply with interest)
    autoLeadScore: s?.autopilot_on ? 0 : s?.auto_lead_score ?? 70,
    requireContact: s?.require_contact !== false,
    settings: s ?? {},
  };
}

// ───────────── strong matches → leads ─────────────
// deno-lint-ignore no-explicit-any
async function autoLeads(rows: any[], offerings: any[], threshold: number) {
  if (!threshold || threshold <= 0) return 0;
  let made = 0;
  // a lead needs someone to talk to: matches still waiting for a contact stay in Opportunities
  for (const r of rows.filter((x) => x.match_score >= threshold && !x.lead_id && (x.contact_email || x.contact_phone))) {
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

// How long a source rests between two checks. Automatic searches that keep finding nothing
// are checked less and less often (1 h → 6 h), so the run's time goes to the ones that deliver.
// deno-lint-ignore no-explicit-any
function restHours(x: any): number {
  if (x.kind === "api") return Number(x.api?.every_hours) || 0;
  const quiet = Math.min(5, Number(x.empty_runs) || 0);
  if (x.kind === "websearch") return 12 + quiet * 4; // each web search costs one Serper credit
  // your own and catalogue sources are read every run, unless they keep failing: then they rest like the others
  return x.auto ? 1 + quiet : x.last_error ? quiet : 0;
}
// tender portals, APIs and web searches carry the clearest buying signals: they go first
const KIND_RANK: Record<string, number> = { api: 0, webpage: 0, websearch: 1, rss: 2, freelancer: 3 };

// asks the AI about one item, inside this run's AI budget; null when there is no model or no budget left
// deno-lint-ignore no-explicit-any
function aiAsker(ai: any, offerings: any[], settings: any, market: Market) {
  if (!ai) return null;
  return async (item: { title: string; summary: string }) => {
    if (budget().ai <= 0 || !clock().enough(25000)) return null;
    budget().ai--;
    try {
      return await aiCheck(ai, item, offerings, settings?.company_name || "our company", marketLabel(market));
    } catch (err) {
      console.error("AI check failed", (err as Error).message);
      budget().ai = 0; // AI not reachable: skip the rest of this run
      return null;
    }
  };
}

// The second step: find the buyer's contact for opportunities saved without one.
// deno-lint-ignore no-explicit-any
async function enrichStep(ask: ReturnType<typeof aiAsker>, limit: number, budgetMs = 45000) {
  const { data: hk } = await db.from("app_secrets").select("secret").eq("name", "hunter_key").maybeSingle();
  return await enrichPending({
    db, hunterKey: hk?.secret ?? null, beat: taskBeat, pdfBudget: budget(),
    ask: ask ? async (item) => { const v = await ask(item); return v ? { buyer: v.buyer, email: v.email } : null; } : undefined,
  }, { limit, budgetMs });
}

// part: "sources" = scan the sources for opportunities (Opportunity Finder agent),
//       "prospects" = due organisation searches (Web Scout agent), "all" = both (Run now / old schedule)
// Every part ends with the enrichment step.
async function run(part: "all" | "sources" | "prospects" = "all") {
  const dl = deadline();
  orgScratch<{ dl: Deadline }>("finder-clock", () => ({ dl })).dl = dl;
  const { offerings, minScore, autoOn, autoLeadScore, requireContact, settings, market } = await loadBasics();
  const ai = settings?.ai_match === false ? null : await loadAIConfig(db, AI_SHARE).catch(() => null);
  const ask = aiAsker(ai, offerings, settings, market);
  const modern = await hasDiscoveryColumns();
  const { data: sk } = await db.from("app_secrets").select("secret").eq("name", "serper_key").maybeSingle();
  const serperKey = sk?.secret ?? null;
  let aiDismissed = 0;
  let aiRescued = 0;
  const sync = await syncAutoSources(offerings, autoOn, market, !!serperKey).catch((e) => ({ error: String(e?.message ?? e) }));
  const lists = await syncAutoSearches(offerings, autoOn, market, settings).catch((e) => ({ error: String(e?.message ?? e) }));
  const { data: allSources } = await db.from("opportunity_sources").select("*").eq("active", true);
  // only the sources that are due, the ones waiting longest first
  const age = (x: { last_fetched_at?: string | null }) => (x.last_fetched_at ? Date.now() - new Date(x.last_fetched_at).getTime() : Infinity);
  const dueSources = (allSources ?? [])
    .filter((x) => age(x) >= restHours(x) * HOUR - 10 * 60000)
    .sort((a, b) => (age(b) === age(a) ? 0 : age(b) > age(a) ? 1 : -1) || (KIND_RANK[a.kind] ?? 9) - (KIND_RANK[b.kind] ?? 9));
  const sources = dueSources.slice(0, SOURCES_PER_RUN);
  let added = 0;
  let leadsMade = 0;
  let waitingContact = 0;
  const report: { source: string; found: number; saved: number; no_contact?: number; error?: string }[] = [];

  // check up to 4 sources at the same time (more at once means more memory in use together)
  const list = part === "prospects" ? [] : sources;
  // a new batch of sources starts only with 50 s left (reading pages and asking the AI takes time)
  for (let b = 0; b < list.length && dl.enough(50000); b += 4) {
    await taskBeat(list.slice(b, b + 4).map((x) => x.name).slice(0, 3).join(", "));
    // Marked as read BEFORE reading: a source so heavy that Supabase stops the worker goes to the back
    // of the queue (and rests longer) instead of being first again, and killing every run after it.
    await db.from("opportunity_sources").update({
      last_fetched_at: new Date().toISOString(),
      last_error: "The last reading of this source didn't finish (Supabase stopped the worker: page too large or too slow). Tried again later.",
    }).in("id", list.slice(b, b + 4).map((x) => x.id));
    if (modern) {
      for (const src of list.slice(b, b + 4)) {
        await db.from("opportunity_sources").update({ empty_runs: Math.min(20, (Number(src.empty_runs) || 0) + 1) }).eq("id", src.id);
      }
    }
    await Promise.all(list.slice(b, b + 4).map(async (src) => {
      try {
        const raw = await fetchSource(src, { offerings, market, serperKey });
        const trust = !!src.api?.trust_all;
        const all = scoreAll(raw, offerings, src.offering_id, trust);
        const matched = all.filter((i) => i.offering_id && i.score >= minScore);
        // Described in other words than the keywords: someone is clearly asking to buy, but the
        // keyword score is too low. These are not thrown away: the AI model reads them (below).
        const unsure = ask
          ? all.filter((i) => !(i.offering_id && i.score >= minScore) && (i.score > 0 || src.offering_id) && hasBuyingIntent(i.title, i.summary))
          : [];
        const candidates = [...matched, ...unsure]
          .sort((x, y) => intentRank(y) - intentRank(x) || y.score - x.score)
          .slice(0, trust ? 40 : CANDIDATES_PER_SOURCE);
        // items not decided this run (the AI budget ran out): not marked as seen, so they are checked next run
        const deferred = new Set<string>();
        let saved = 0;
        let pending = 0;
        if (candidates.length) {
          // only items not saved before get the extra work (deadline, budget, AI)
          const keyOf = (i: FoundItem) => dedupeKey(src, i).slice(0, 1000);
          const { data: known } = await db.from("opportunities").select("dedupe_key").in("dedupe_key", candidates.map(keyOf));
          const knownSet = new Set((known ?? []).map((k) => k.dedupe_key));
          const rows: Record<string, unknown>[] = [];
          for (const i of candidates) {
            const key = keyOf(i);
            if (knownSet.has(key)) continue;
            knownSet.add(key);
            const text = `${i.title} ${i.summary ?? ""}`;
            const strong = !!i.offering_id && i.score >= minScore;
            const row: Record<string, unknown> = {
              source_id: src.id,
              source_name: src.name,
              url: i.url.slice(0, 1000),
              dedupe_key: key,
              title: i.title.slice(0, 300),
              summary: i.summary?.slice(0, 1500) || null,
              published_at: i.published_at,
              offering_id: i.offering_id ?? src.offering_id ?? null,
              match_score: i.score,
              matched: i.matched,
              contact_email: i.contact_email,
              contact_phone: i.contact_phone,
              budget: i.budget ?? extractBudget(text),
              // every row needs the same fields, or the database fills missing ones with empty values
              status: "new",
              deadline: i.deadline ?? extractDeadline(text),
              doc_read: !!i.doc_read,
              ai_fit: null,
              ai_reason: null,
              ai_checked: false,
              org_name: null,
            };
            // a tender whose last date has passed is not an opportunity any more (checked before the AI, to save its budget)
            if (!trust && closedAlready(text)) continue;
            const v = ask && !trust ? await ask({ title: i.title, summary: i.summary ?? "" }) : null;
            if (v) {
              row.ai_fit = v.fit;
              row.ai_reason = v.reason;
              row.ai_checked = true;
              row.deadline = row.deadline ?? v.deadline;
              row.budget = row.budget ?? v.budget;
              row.org_name = v.buyer;
              if (!i.contact_email && v.email && text.toLowerCase().includes(v.email)) row.contact_email = v.email;
              if (v.fit !== "no" && v.offering_id && (!strong || !row.offering_id)) row.offering_id = v.offering_id;
              if (strong) {
                if (v.fit === "no") { row.status = "dismissed"; aiDismissed++; }
                if (v.fit === "maybe") row.match_score = Math.min(i.score, 60);
                if (v.fit === "yes") row.match_score = Math.min(100, i.score + 10);
              } else if (v.fit === "yes") {
                row.match_score = 70;
                aiRescued++;
              } else if (v.fit === "maybe") {
                row.match_score = 50;
              }
            }
            // Only important opportunities are saved:
            //   with an AI: only what it calls a good fit ("maybe" only for a tender or RFP)
            //   without an AI verdict: only a clear buying signal with a very sure keyword match
            const signal = intentOf(text);
            if (!trust) {
              if (v) {
                if (v.fit === "no" || (v.fit === "maybe" && signal !== "tender" && signal !== "rfp")) {
                  // kept as "Not relevant" (hidden), so the same item is never checked or paid for again
                  if (row.status !== "dismissed") aiDismissed++;
                  row.status = "dismissed";
                  row.offering_id = row.offering_id ?? i.offering_id ?? src.offering_id ?? offerings[0]?.id ?? null;
                }
              } else if (ask) {
                // an AI is connected but out of budget for this run: decide next run, unless the match is certain
                if (!(strong && signal && i.score >= SURE_WITHOUT_AI)) {
                  deferred.add(key);
                  continue;
                }
              } else if (!(strong && signal)) {
                continue;
              }
            }
            if (!row.offering_id) continue;
            const hasContact = hasUsableContact({ email: row.contact_email as string | null, phone: row.contact_phone as string | null });
            if (modern) {
              row.contact_status = hasContact ? "found" : "pending";
              row.intent = intentOf(text);
            }
            if (!hasContact && row.status === "new") pending++;
            rows.push(row);
          }
          if (rows.length) {
            // the same item is never saved twice (even from two sources)
            const { data, error } = await db.from("opportunities")
              .upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true })
              .select("id, title, url, source_name, offering_id, match_score, contact_email, contact_phone, lead_id, status");
            if (error) throw error;
            const fresh = (data ?? []).filter((r) => r.status !== "dismissed");
            saved = fresh.length;
            leadsMade += await autoLeads(fresh, offerings, autoLeadScore);
          }
        }
        // remember every item looked at on web pages, so their pages aren't read again next time
        if (src.kind === "webpage" && raw.length) {
          const seen = raw.filter((i) => !deferred.has(dedupeKey(src, i).slice(0, 1000)));
          if (seen.length) await db.from("seen_items").upsert(seen.map((i) => ({ key: `${src.id}|${dedupeKey(src, i)}`.slice(0, 1000) })), { onConflict: "key", ignoreDuplicates: true });
        }
        added += saved;
        waitingContact += pending;
        await db.from("opportunity_sources").update({
          last_fetched_at: new Date().toISOString(), last_found: saved, last_error: null,
          ...(modern ? { empty_runs: saved ? 0 : Math.min(20, (Number(src.empty_runs) || 0) + 1) } : {}),
        }).eq("id", src.id);
        report.push({ source: src.name, found: candidates.length, saved, ...(pending ? { no_contact: pending } : {}) });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // a source that keeps failing is tried less and less often (up to every 6 hours), never dropped
        await db.from("opportunity_sources").update({
          last_fetched_at: new Date().toISOString(), last_error: msg.slice(0, 300),
          ...(modern ? { empty_runs: Math.min(20, (Number(src.empty_runs) || 0) + 1) } : {}),
        }).eq("id", src.id);
        report.push({ source: src.name, found: 0, saved: 0, error: msg });
      }
    }));
  }

  if (added > 0) {
    await db.from("alerts").insert({
      kind: "info",
      title: `${added} new ${added === 1 ? "opportunity" : "opportunities"} found${leadsMade ? `, ${leadsMade} added to Leads` : ""}${aiDismissed ? ` (AI removed ${aiDismissed} that didn't fit)` : ""}`,
      body: waitingContact ? `${waitingContact} have no contact yet: their contact details are being looked up.` : "Open Opportunities to review and contact them.",
      link: "/opportunities",
    });
  }
  const prospects = part === "sources" ? null : await dueProspectSearch(dl).catch((e) => ({ error: String(e?.message ?? e) }));
  const prospectsSaved = prospects && !("error" in prospects) ? (prospects as { saved?: number }).saved ?? 0 : 0;
  // step 2: contacts for what was saved without one (this run's and earlier ones)
  // (one contact lookup can take ~30 s, so a new one starts only with 40 s to spare)
  const enrich = modern && dl.enough(50000)
    ? await enrichStep(ask, part === "all" ? 2 : 3, dl.left() - 40000).catch((e) => ({ checked: 0, found: 0, not_found: 0, note: String(e?.message ?? e) }))
    : { checked: 0, found: 0, not_found: 0 };
  // remembered for Settings: proves the schedule is running and shows what the last run did
  const last = part === "prospects"
    ? { ...(settings?.finder_last_run ?? {}), at: new Date().toISOString(), prospects: prospectsSaved }
    : {
      at: new Date().toISOString(), added, leads: leadsMade, no_contact: waitingContact, sources: report.length,
      waiting: Math.max(0, dueSources.length - report.length), contacts_found: enrich.found,
      problems: report.filter((r) => r.error).length,
      prospects: part === "sources" ? Number(settings?.finder_last_run?.prospects ?? 0) : prospectsSaved,
    };
  await db.from("bot_settings").update({ finder_last_run: last }).eq("id", 1);
  return {
    added, leads: leadsMade, no_contact: waitingContact, require_contact: requireContact, ai_dismissed: aiDismissed, ai_rescued: aiRescued,
    ai_used: !!ai, report, sync, lists, prospects, enrich, sources_waiting: Math.max(0, dueSources.length - report.length),
  };
}

// ───────────── agent tasks (sent by the orchestrator) ─────────────
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const TASKS: Record<string, TaskHandler> = {
  // Opportunity Finder: tenders, requests and public posts that show someone needs what you sell
  scan_sources: async () => {
    const r = await run("sources");
    const n = r.added;
    const problems = r.report.filter((x) => x.error).length;
    const bits = [
      n ? `Found ${plural(n, "new opportunity", "new opportunities")} in ${plural(r.report.length, "source", "sources")}` : "",
      n && r.leads ? `${r.leads} added to Leads` : "",
      r.ai_rescued ? `the AI recognised ${r.ai_rescued} described in other words` : "",
      r.enrich.found ? `found the contact for ${plural(r.enrich.found, "opportunity", "opportunities")}` : "",
    ].filter(Boolean);
    return {
      leads_found: n,
      summary: bits.length
        ? bits.join(", ").replace(/^./, (c) => c.toUpperCase())
        : problems ? `Scanned ${plural(r.report.length, "source", "sources")}, nothing new; ${problems} could not be read (Automation → Sources)` : null,
      waiting: r.report.length || r.sources_waiting || !("total" in r.sync) || r.sync.total
        ? null
        : "Nothing to search for yet. Add what you sell in Settings → Business profile and the searches are created automatically.",
      sources: r.report.length, problems, waiting_for_contact: r.no_contact, contacts_found: r.enrich.found, ai_used: r.ai_used,
    };
  },
  // Web Scout: organisations that fit the ideal customer, and the contact details of what was found
  scout_companies: async () => {
    // deno-lint-ignore no-explicit-any
    const r = await run("prospects") as any;
    const p = r.prospects;
    const contacts = r.enrich?.found ? `found the contact for ${plural(r.enrich.found, "opportunity", "opportunities")}` : "";
    if (!p) return contacts ? { summary: contacts.replace(/^./, (c: string) => c.toUpperCase()), contacts_found: r.enrich.found } : {};
    if (p.error) return { summary: `Organisation search could not run: ${p.error}`, problem: true };
    return {
      leads_found: p.saved ?? 0,
      summary: [`Searched "${p.search}": ${p.found} found, ${p.saved} new with a contact${p.verified ? ` (${p.verified} with a checked email)` : ""}`, contacts].filter(Boolean).join("; "),
      found: p.found, saved: p.saved, no_contact: p.no_contact, contacts_found: r.enrich?.found ?? 0,
    };
  },
};

Deno.serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const who = await caller(req);
  if (!who) return json({ error: "not allowed" }, 401);

  try {
    const body = await req.json().catch(() => ({}));
    if (who.cron) {
      if (body?.action === "task") {
        const r = await runAgentTask(plain, body, TASKS);
        return json(r.body, r.status);
      }
      // a schedule call without an organisation = every organisation, one after the other
      if (body?.action === "run") return json(await runForOrgs(plain, body.org_id, () => run()));
      if (!isUuid(body?.org_id)) return json({ error: "org_id is needed for this action" }, 400);
    }
    const org = who.cron ? body.org_id : who.org_id;
    return await runAsOrg(org as string, () => handle(body, who));
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : "server error" }, 500);
  }
}));

// everything a signed-in team member can ask for, inside their organisation
// deno-lint-ignore no-explicit-any
async function handle(body: any, who: { role: "admin" | "rep" }): Promise<Response> {
  {
    if (ADMIN_ACTIONS.has(body?.action) && who.role !== "admin") return json({ error: ADMIN_ONLY }, 403);
    if (body?.action === "run") return json(await run());

    if (body?.action === "sync") {
      const { offerings, autoOn, market, settings } = await loadBasics();
      const { data: sk } = await db.from("app_secrets").select("secret").eq("name", "serper_key").maybeSingle();
      const sources = await syncAutoSources(offerings, autoOn, market, !!sk?.secret);
      const lists = await syncAutoSearches(offerings, autoOn, market, settings).catch((e) => ({ error: String(e?.message ?? e) }));
      return json({ ...sources, lists });
    }

    // "Find contact": look for the buyer's contact now (one opportunity, or the next few waiting)
    if (body?.action === "enrich") {
      if (!(await hasDiscoveryColumns())) return json({ error: "Run supabase/migrations/025_discovery.sql in Supabase first." }, 400);
      const { offerings, settings, market } = await loadBasics();
      const ai = settings?.ai_match === false ? null : await loadAIConfig(db, AI_SHARE).catch(() => null);
      const ask = aiAsker(ai, offerings, settings, market);
      if (!body.opportunity_id) return json(await enrichStep(ask, 6));
      if (!isUuid(body.opportunity_id)) return json({ error: "Opportunity not found" }, 404);
      const { data: opp } = await db.from("opportunities").select("*").eq("id", body.opportunity_id).maybeSingle();
      if (!opp) return json({ error: "Opportunity not found" }, 404);
      const { data: src } = opp.source_id ? await db.from("opportunity_sources").select("kind").eq("id", opp.source_id).maybeSingle() : { data: null };
      const { data: hk } = await db.from("app_secrets").select("secret").eq("name", "hunter_key").maybeSingle();
      const patch = await enrichOne({ ...opp, enrich_attempts: 0 }, {
        db, hunterKey: hk?.secret ?? null,
        ask: ask ? async (item) => { const v = await ask(item); return v ? { buyer: v.buyer, email: v.email } : null; } : undefined,
      }, src?.kind ?? null);
      // asked for by a person: the answer is final either way, so it isn't tried again in the background
      if (patch.contact_status === "pending") patch.contact_status = "not_found";
      const { data: updated, error } = await db.from("opportunities").update(patch).eq("id", opp.id).select().single();
      if (error) return json({ error: error.message }, 400);
      return json({ found: patch.contact_status === "found", opportunity: updated });
    }

    if (body?.action === "test") {
      const { offerings, minScore, market } = await loadBasics();
      const src = { id: body.source_id || "test", kind: body.kind, url: body.url, query: body.query, follow: !!body.follow, api: body.api ?? {} };
      let items: FoundItem[];
      // deno-lint-ignore no-explicit-any
      let detected: any = null;
      if (body.kind === "api") {
        const r = await readApi(src, offerings, typeof body.secret === "string" && body.secret ? body.secret : null);
        items = r.items;
        detected = r.detected;
      } else {
        items = await fetchSource(src, { useSeen: false, follow: !!body.follow, offerings, market });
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
    // Client Finder: import a list (CSV) → checked prospects
    if (body?.action === "import_list") {
      const r = await importList(body);
      return json(r, "error" in r ? 400 : 200);
    }

    // Client Finder: run one search now (from the Find clients page)
    if (body?.action === "prospect_run") {
      const { data: search } = await db.from("prospect_searches").select("*").eq("id", body.search_id).maybeSingle();
      if (!search) return json({ error: "Search not found" }, 404);
      const r = await runSearchAndRecord(search);
      return json(r, "error" in r ? 400 : 200);
    }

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
  }
}
