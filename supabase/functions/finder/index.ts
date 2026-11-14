// PlinkMind Sales — Opportunity Finder
// Finds public needs and tenders that match your offerings and puts them on the Opportunities page.
// Strong matches become leads in the pipeline automatically.
//
// Sources:
//   • automatic — built from your Offerings: Bing News + Freelancer.com searches (auto.ts)
//   • connected platforms — public listing pages watched for new items: iDEX challenges, tender portals… (web.ts)
//   • your own — Google Alerts / any RSS feed
//   • APIs — any platform's JSON API with your API key (api.ts); keys are stored server-side only
//   • organisations — Find clients searches: OpenStreetMap (free), Google Maps, Serper, Apollo (prospects.ts)
//
// Contact rule: when "Only keep opportunities with a contact" is on (bot_settings.require_contact, default on),
// nothing is saved unless it has an email or a phone number. Checked before the AI check, so no AI quota is wasted.
//
// Deploy: supabase functions deploy finder --no-verify-jwt
//         (files: index.ts, feeds.ts, match.ts, auto.ts, web.ts, api.ts, smart.ts, ai.ts, prospects.ts)
// Secret: CRON_SECRET (same text used in 006_schedule.sql)
//
// Actions (POST JSON):
//   { action: "run" }                              → sync automatic sources, check all active sources (cron or team member)
//   { action: "sync" }                             → rebuild automatic sources from Offerings (team member)
//   { action: "test", kind, url?, query?, follow? } → preview what a source would find (team member)
//   { action: "import_site", url }                  → read your website and suggest offerings (team member)
//   { action: "save_secret", source_id, secret }    → store / remove an API key for an API source (team member)

import { createClient } from "npm:@supabase/supabase-js@2";
import { ADMIN_ONLY, isCronRequest, teamUser, withCors } from "./security.ts";
import { isUuid, orgScratch, runAsOrg, runForOrgs, tenantClient } from "./tenant.ts";
import { runAgentTask, taskBeat, type TaskHandler } from "./tasks.ts";
import { fetchFeed, fetchFreelancer, type FoundItem } from "./feeds.ts";
import { extractContacts, scoreItem } from "./match.ts";
import { wantedSources } from "./auto.ts";
import { extractListing, fetchHtml, importSite, pageText, probeUrl } from "./web.ts";
import { fetchApi, type ApiConfig } from "./api.ts";
import { parseFeed } from "./feeds.ts";
import { aiCheck, extractBudget, extractDeadline, extractEmail, pdfLinks, readPdf } from "./smart.ts";
import { loadAIConfig } from "./ai.ts";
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
const PDFS_PER_RUN = 8;       // tender documents read per run
const AI_CHECKS_PER_RUN = 15; // new matches double-checked by the AI per run
// per organisation and run (never shared between two organisations running at the same time)
const budget = () => orgScratch("finder-budget", () => ({ pdf: PDFS_PER_RUN, ai: AI_CHECKS_PER_RUN }));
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
          if (budget().pdf <= 0) break;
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
async function runProspectSearch(search: any) {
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

  if (provider === "apollo") {
    const apolloKey = key("apollo_key");
    if (!apolloKey) throw new Error("Add your Apollo.io API key in Find clients → Keys.");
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
    const started = Date.now();
    const orgs = await osmPlaces(String(search.query ?? ""), String(search.city ?? ""), Math.min(60, Number(search.max_results) || 20) * 2);
    found = orgs.length;
    const ids = orgs.map((o) => `osm:${o.id}`);
    const { data: known } = ids.length ? await db.from("opportunities").select("dedupe_key").in("dedupe_key", ids) : { data: [] };
    const knownSet = new Set((known ?? []).map((k) => k.dedupe_key));
    const todo = orgs.filter((o) => !knownSet.has(`osm:${o.id}`)).slice(0, Math.min(60, Number(search.max_results) || 20));
    fresh = todo.length;
    let siteReads = 0;
    for (let i = 0; i < todo.length; i += 4) {
      await Promise.all(todo.slice(i, i + 4).map(async (o) => {
        let email = o.email;
        let source: Prospect["email_source"] = email ? "website" : null;
        let phone = o.phone;
        let description = `${o.kind.replace(/s$/, "")} in ${o.city ?? search.city}.`;
        // no email on the map → read their own website's contact page (max 15 per search)
        // (stop reading websites after ~90 s, so the whole run stays inside Supabase's time limit)
        if (!email && o.website && siteReads < 15 && Date.now() - started < 90000) {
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
  } else {
    let places;
    if (provider === "serper") {
      const k = key("serper_key");
      if (!k) throw new Error("Add your Serper API key in Find clients → Keys.");
      places = await serperPlaces(k, text, Math.min(60, Number(search.max_results) || 20));
    } else {
      const k = key("google_places_key");
      if (!k) throw new Error("Add your Google Places API key in Find clients → Keys.");
      places = await googlePlaces(k, text, Math.min(60, Number(search.max_results) || 20));
    }
    found = places.length;
    // organisations already found before are skipped (by place ID)
    const ids = places.map((p) => `gplace:${p.place_id}`);
    const { data: known } = ids.length ? await db.from("opportunities").select("dedupe_key").in("dedupe_key", ids) : { data: [] };
    const knownSet = new Set((known ?? []).map((k) => k.dedupe_key));
    const todo = places.filter((p) => !knownSet.has(`gplace:${p.place_id}`));
    fresh = todo.length;
    for (let i = 0; i < todo.length; i += 4) {
      const batch = await Promise.all(todo.slice(i, i + 4).map((p) => buildProspect(p, { hunterKey, hunterLeft: hunter.left }).catch(() => null)));
      // a website we couldn't read (blocked / down) gives nothing worth saving
      for (const r of batch) if (r && r.name && !r.note) results.push({ ...r, dedupe: `gplace:${r.place_id}` });
    }
  }
  await hunter.save();

  // the contact rule: organisations without a working email or a phone number are not saved
  const requireContact = settings?.require_contact !== false;
  const kept = requireContact ? results.filter(hasUsableContact) : results;
  const noContact = results.length - kept.length;

  const providerName = provider === "serper" ? "Maps (Serper)" : provider === "osm" ? "OpenStreetMap" : "Google Maps";
  const label = provider === "apollo"
    ? `Apollo · ${search.titles}${search.city ? ` · ${search.city}` : ""}`
    : `${providerName} · ${search.query}${search.city ? ` · ${search.city}` : ""}`;
  const rows = kept.map((r) => prospectRow(r, {
    label,
    title: `${r.name}${search.city ? ` — ${search.city}` : ""}`,
    summary: [r.description, provider === "apollo" ? `Contact: ${r.contact_name ?? ""}${r.contact_title ? `, ${r.contact_title}` : ""}.` : `Found by searching "${text}"${provider === "osm" ? " on OpenStreetMap" : ""}.`, r.phone && `Phone: ${r.phone}`].filter(Boolean).join(" "),
    offering_id: search.offering_id, auto: search.auto_email !== false, search_id: search.id, matched: String(search.query || search.titles || ""),
  }));
  let saved = 0;
  if (rows.length) {
    const { data, error } = await db.from("opportunities").upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("id");
    if (error) throw error;
    saved = data?.length ?? 0;
  }
  return {
    found, new: fresh, saved, verified: kept.filter((r) => isSendable(r.email_status)).length, no_contact: noContact,
    no_website: provider === "apollo" || provider === "osm" ? 0 : fresh - results.length,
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
async function runSearchAndRecord(search: any) {
  try {
    const r = await runProspectSearch(search);
    if (search.id) await db.from("prospect_searches").update({ last_run_at: new Date(Date.now()).toISOString(), last_found: r.saved, last_error: null }).eq("id", search.id);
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
    if (search.id) await db.from("prospect_searches").update({ last_run_at: new Date(Date.now()).toISOString(), last_error: msg.slice(0, 300) }).eq("id", search.id);
    return { error: msg };
  }
}

// one due search per finder run (keeps the run short and Google/Hunter usage low)
async function dueProspectSearch() {
  const { data } = await db.from("prospect_searches").select("*").eq("active", true).order("last_run_at", { ascending: true, nullsFirst: true }).limit(20);
  const due = (data ?? []).find((x) => !x.last_run_at || Date.now() - new Date(x.last_run_at).getTime() >= (Number(x.every_days) || 7) * 86400000 - 3600000);
  if (!due) return null;
  return { search: due.query || due.titles, ...(await runSearchAndRecord(due)) };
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
      const v = await aiCheck(ai, { title: item.title, summary: text }, offerings, settings?.company_name || "our company");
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
    requireContact: s?.require_contact !== false,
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

// part: "sources" = scan the sources for opportunities (Opportunity Finder agent),
//       "prospects" = one due organisation search (Web Scout agent), "all" = both (Run now / old schedule)
async function run(part: "all" | "sources" | "prospects" = "all") {
  const { offerings, minScore, autoOn, autoLeadScore, requireContact, settings } = await loadBasics();
  const ai = settings?.ai_match === false ? null : await loadAIConfig(db).catch(() => null);
  let aiDismissed = 0;
  const sync = await syncAutoSources(offerings, autoOn).catch((e) => ({ error: String(e?.message ?? e) }));
  const { data: allSources } = await db.from("opportunity_sources").select("*").eq("active", true);
  // API sources can be checked less often, to stay inside the API plan's limits
  const sources = (allSources ?? []).filter((x) => {
    // Freelancer.com never shows the client's email or phone: pointless when a contact is required
    if (requireContact && x.kind === "freelancer") return false;
    const every = Number(x.kind === "api" ? x.api?.every_hours : 0) || 0;
    return !every || !x.last_fetched_at || Date.now() - new Date(x.last_fetched_at).getTime() >= every * 3600000 - 10 * 60000;
  });
  let added = 0;
  let leadsMade = 0;
  let noContact = 0;
  const report: { source: string; found: number; saved: number; no_contact?: number; error?: string }[] = [];

  // check up to 6 sources at the same time
  const list = part === "prospects" ? [] : (sources ?? []);
  for (let b = 0; b < list.length; b += 6) {
    await taskBeat(list.slice(b, b + 6).map((x) => x.name).slice(0, 3).join(", "));
    await Promise.all(list.slice(b, b + 6).map(async (src) => {
      try {
        const raw = await fetchSource(src, { offerings });
        const scored = score(raw, offerings, src.offering_id, minScore, !!src.api?.trust_all);
        // the contact rule: keep only matches with an email or a phone number
        const items = requireContact ? scored.filter((i) => hasUsableContact({ email: i.contact_email, phone: i.contact_phone })) : scored;
        const skipped = scored.length - items.length;
        noContact += skipped;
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
            if (ai && budget().ai > 0 && i.score >= minScore && !src.api?.trust_all) {
              budget().ai--;
              try {
                const v = await aiCheck(ai, { title: i.title, summary: i.summary ?? "" }, offerings, settings?.company_name || "our company");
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
                budget().ai = 0; // AI not reachable: skip the rest of this run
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
        report.push({ source: src.name, found: scored.length, saved, ...(skipped ? { no_contact: skipped } : {}) });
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
  const prospects = part === "sources" ? null : await dueProspectSearch().catch((e) => ({ error: String(e?.message ?? e) }));
  const prospectsSaved = prospects && !("error" in prospects) ? (prospects as { saved?: number }).saved ?? 0 : 0;
  // remembered for the Get started page: proves the schedule is running and shows what the last run did
  const last = part === "prospects"
    ? { ...(settings?.finder_last_run ?? {}), at: new Date().toISOString(), prospects: prospectsSaved }
    : {
      at: new Date().toISOString(), added, leads: leadsMade, no_contact: noContact, sources: report.length,
      problems: report.filter((r) => r.error).length,
      prospects: part === "sources" ? Number(settings?.finder_last_run?.prospects ?? 0) : prospectsSaved,
    };
  await db.from("bot_settings").update({ finder_last_run: last }).eq("id", 1);
  return { added, leads: leadsMade, no_contact: noContact, require_contact: requireContact, ai_dismissed: aiDismissed, ai_used: !!ai, report, sync, prospects };
}

// ───────────── agent tasks (sent by the orchestrator) ─────────────
const TASKS: Record<string, TaskHandler> = {
  // Opportunity Finder: tenders, public posts, platforms and APIs that show someone needs what you sell
  scan_sources: async () => {
    const r = await run("sources");
    const n = r.added;
    const problems = r.report.filter((x) => x.error).length;
    return {
      leads_found: n,
      summary: n
        ? `Found ${n} new ${n === 1 ? "opportunity" : "opportunities"} in ${r.report.length} sources${r.leads ? `, ${r.leads} added to Leads` : ""}`
        : problems ? `Scanned ${r.report.length} sources, nothing new; ${problems} could not be read (see Sources)` : null,
      waiting: r.report.length ? null : "No sources to scan yet. Add what you sell in Offerings (or connect your website) and they are created automatically.",
      sources: r.report.length, problems, no_contact: r.no_contact, ai_used: r.ai_used,
    };
  },
  // Web Scout: organisations that fit the ideal customer (OpenStreetMap, Google Maps, Serper, Apollo)
  scout_companies: async () => {
    const { count } = await db.from("prospect_searches").select("id", { count: "exact", head: true }).eq("active", true);
    if (!count) return { waiting: "No organisation searches yet. Connect your website, or add a search in Find clients." };
    // deno-lint-ignore no-explicit-any
    const p = (await run("prospects")).prospects as any;
    if (!p) return {}; // every search has run recently
    if (p.error) return { summary: `The search "${p.search ?? ""}" could not run: ${p.error}`, problem: true };
    return {
      leads_found: p.saved ?? 0,
      summary: `Searched "${p.search}": ${p.found} found, ${p.saved} new with a contact${p.verified ? ` (${p.verified} with a checked email)` : ""}`,
      found: p.found, saved: p.saved, no_contact: p.no_contact,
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
