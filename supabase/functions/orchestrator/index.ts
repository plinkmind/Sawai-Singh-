// PlinkMind Sales — Orchestrator: the agent that runs the other agents.
//
// Every 2 minutes (schedule, 030_schedule_setup.sql) it:
//   1. takes back tasks whose worker went silent, so they are retried
//   2. queues each agent's repeating task when it is due (per organisation, only while its agents are running)
//   3. claims the due tasks and hands each one to the function that does the work:
//        scan_sources, scout_companies → finder      outreach, qualify_leads → autopilot
//        reminders, manage, daily_brief, health_check → notify     analyze_website → here (website.ts)
// Each worker reports the real outcome to the queue. The AI Agents page reads the
// agents, agent_tasks and agent_activity tables: it shows nothing that didn't happen.
//
// Deploy: supabase functions deploy orchestrator --no-verify-jwt
//         (files: index.ts, website.ts, ai.ts, security.ts, tenant.ts, tasks.ts)
// Secrets: CRON_SECRET (same as the other functions)
//
// Actions (POST JSON):
//   { action: "tick" }               → schedule only (x-cron-secret)
//   { action: "task", task_id }      → schedule only: a task this function does itself
//   { action: "kick" }               → signed-in admin: hand out this organisation's due tasks now
//                                       (right after pressing Start, or "Read my website")
// deno-lint-ignore-file no-explicit-any

import { createClient } from "npm:@supabase/supabase-js@2";
import { isCronRequest, teamUser, withCors } from "./security.ts";
import { tenantClient } from "./tenant.ts";
import { type AgentTask, runAgentTask, taskBeat, type TaskHandler } from "./tasks.ts";
import { loadAIConfig, modelLabel } from "./ai.ts";
import { deadline } from "./deadline.ts";
import { aiProfile, contentHash, crawlSite, icpSummary, planFromProfile, type Profile, rulesProfile } from "./website.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
const plain = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const db = tenantClient(plain);
const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";

// which function does which task
const WORKER: Record<string, string> = {
  scan_sources: "finder",
  scout_companies: "finder",
  outreach: "autopilot",
  qualify_leads: "autopilot",
  reminders: "notify",
  manage: "notify",
  daily_brief: "notify",
  health_check: "notify",
  analyze_website: "orchestrator",
};

// ───────────── Reading the customer's website ─────────────
const list = (v: unknown): string[] => String(v ?? "").split(/,|;|\n/).map((x) => x.trim()).filter(Boolean);

async function analyzeWebsite(task: AgentTask) {
  const { data: settings } = await db.from("bot_settings").select("*").eq("id", 1).maybeSingle();
  let { data: site } = await db.from("websites").select("*").maybeSingle();
  if (!site) {
    // an organisation from before this update: use the address already saved in Bot knowledge
    const known = String(settings?.website_url || settings?.website || "").trim();
    if (!known) return { waiting: "Connect your website (Settings → Business profile) so the agents can learn what you sell." };
    const { data: made, error } = await db.from("websites").insert({ url: known }).select().single();
    if (error) throw new Error(error.message);
    site = made;
  }

  // This runs in the orchestrator's worker, which may already have used part of Supabase's time
  // limit on earlier check-ins. Reading pages gets what's left minus time for the AI and saving.
  const dl = deadline();
  if (!dl.enough(60000)) throw new Error("Not enough time left in this worker to read the website; trying again in a minute");
  await db.from("websites").update({ status: "analysing", last_error: null }).eq("id", site.id);
  try {
    const crawl = await crawlSite(site.url, { onPage: (u) => taskBeat(u), deadlineMs: Math.min(70000, dl.left() - 45000) });
    const hash = await contentHash(crawl.pages);
    const { data: oldProfile } = await db.from("business_profiles").select("org_id, edited_at").maybeSingle();
    const now = new Date().toISOString();

    // the weekly re-read: nothing changed on the website → nothing to do
    if (!task.manual && oldProfile && hash === site.content_hash) {
      await db.from("websites").update({ status: "ready", last_crawled_at: now, pages_read: crawl.pages.length }).eq("id", site.id);
      return { unchanged: true, pages: crawl.pages.length };
    }

    // the knowledge base: the text of every page read
    await db.from("website_pages").delete().eq("website_id", site.id);
    const { error: pagesError } = await db.from("website_pages").insert(crawl.pages.map((p) => ({
      website_id: site.id, url: p.url.slice(0, 1000), kind: p.kind, title: p.title || null, content: p.text,
    })));
    if (pagesError) throw new Error(pagesError.message);

    // an admin corrected the profile by hand → the automatic re-read keeps their version
    const keepEdits = !task.manual && !!oldProfile?.edited_at;
    let profile: Profile | null = null;
    let method = "rules";
    let model: string | null = null;
    let aiProblem: string | null = null;
    if (!keepEdits) {
      const ai = await loadAIConfig(db).catch(() => null);
      if (ai) {
        try {
          // the rule-based reading is used if the AI doesn't answer in the time left
          profile = await aiProfile(ai, crawl, Math.max(10000, Math.min(60000, dl.left() - 10000)));
          method = "ai";
          model = modelLabel(ai);
        } catch (e) {
          aiProblem = (e as Error).message;
          console.error("AI profile failed, using the rule-based reading:", aiProblem);
        }
      }
      profile = profile ?? rulesProfile(crawl);

      const { error: e1 } = await db.from("business_profiles").upsert({
        website_id: site.id, company_name: profile.company_name, description: profile.description,
        industry: profile.industry, business_model: profile.business_model,
        products: profile.products, services: profile.services,
        target_geography: [...profile.cities, ...profile.regions], ideal_customers: profile.ideal_customers,
        keywords: profile.keywords, problems_solved: profile.problems_solved, advantages: profile.advantages,
        case_studies: profile.case_studies, pricing: profile.pricing,
        method, model, source_pages: crawl.pages.map((p) => p.url), edited_at: null, updated_at: now,
      });
      if (e1) throw new Error(e1.message);
      const { error: e2 } = await db.from("ideal_customer_profiles").upsert({
        summary: icpSummary(profile), industries: profile.industry ? [profile.industry] : [],
        organisation_types: profile.ideal_customers, decision_makers: profile.decision_makers,
        geographies: [...profile.cities, ...profile.regions], buying_signals: profile.buying_signals,
        exclusions: profile.exclusions, method, edited_at: null, updated_at: now,
      });
      if (e2) throw new Error(e2.message);
    }

    // put the profile to work, only where nothing is set up yet
    let offeringsMade = 0;
    let searchesMade = 0;
    if (profile) {
      const [{ count: offeringCount }, { count: searchCount }] = await Promise.all([
        db.from("offerings").select("id", { count: "exact", head: true }),
        db.from("prospect_searches").select("id", { count: "exact", head: true }),
      ]);
      const plan = planFromProfile(profile, { offerings: offeringCount ?? 0, searches: searchCount ?? 0, cities: list(settings?.target_cities) }, site.url);
      let firstOffering: string | null = null;
      if (plan.offerings.length) {
        const { data: made, error } = await db.from("offerings").insert(plan.offerings).select("id");
        if (error) throw new Error(error.message);
        offeringsMade = made?.length ?? 0;
        firstOffering = made?.[0]?.id ?? null;
      }
      if (plan.searches.length) {
        if (!firstOffering) firstOffering = (await db.from("offerings").select("id").eq("active", true).order("created_at").limit(1).maybeSingle()).data?.id ?? null;
        const { data: made, error } = await db.from("prospect_searches").insert(plan.searches.map((s) => ({ ...s, offering_id: firstOffering }))).select("id");
        if (error) throw new Error(error.message);
        searchesMade = made?.length ?? 0;
      }
      // fill empty settings only; what the customer wrote is never overwritten
      const patch: Record<string, unknown> = {};
      if (!String(settings?.website_url ?? "").trim()) patch.website_url = site.url;
      if (!String(settings?.website ?? "").trim()) patch.website = site.url;
      if (!String(settings?.about ?? "").trim() && profile.description) patch.about = profile.description;
      if (!String(settings?.target_cities ?? "").trim() && profile.cities.length) patch.target_cities = profile.cities.slice(0, 6).join(", ");
      if (Object.keys(patch).length) await db.from("bot_settings").update(patch).eq("id", 1);
      // Suggest the target market from the website (local when it names cities, else the whole
      // country). Separate update: on an install without 025_discovery.sql it is simply skipped.
      if (!String(settings?.target_market ?? "").trim()) {
        const market: Record<string, unknown> = { target_market: plan.market.scope };
        if (plan.market.country && !String(settings?.target_country ?? "").trim()) market.target_country = plan.market.country;
        const { error } = await db.from("bot_settings").update(market).eq("id", 1);
        if (error) console.warn("target market not saved (run 025_discovery.sql):", error.message);
      }
    }

    await db.from("websites").update({
      status: "ready", last_crawled_at: now, pages_read: crawl.pages.length, content_hash: hash,
      changed_at: hash === site.content_hash ? site.changed_at : now, last_error: crawl.errors[0]?.slice(0, 300) ?? null,
    }).eq("id", site.id);

    const host = new URL(site.url).hostname.replace(/^www\./, "");
    const did = [
      keepEdits ? "kept your edited profile" : `${oldProfile ? "updated" : "built"} your business profile${method === "rules" ? " (basic reading — connect an AI model in Settings → Bot knowledge for a fuller one)" : ""}`,
      offeringsMade ? `added ${offeringsMade} offering${offeringsMade === 1 ? "" : "s"} (review them in Settings → Business profile)` : "",
      searchesMade ? `set up ${searchesMade} organisation search${searchesMade === 1 ? "" : "es"}` : "",
      offeringsMade ? "buying-intent searches start with the next scan" : "",
    ].filter(Boolean).join(", ");
    return {
      summary: `Read ${crawl.pages.length} page${crawl.pages.length === 1 ? "" : "s"} of ${host} and ${did}`,
      waiting: null,
      pages: crawl.pages.length, method, ai_problem: aiProblem, offerings_added: offeringsMade, searches_added: searchesMade,
      page_problems: crawl.errors.length,
    };
  } catch (e) {
    await db.from("websites").update({ status: "error", last_error: (e as Error).message.slice(0, 300) }).eq("id", site.id);
    throw e;
  }
}

const TASKS: Record<string, TaskHandler> = { analyze_website: analyzeWebsite };

// ───────────── handing out the work ─────────────
async function dispatch(t: { id: string; kind: string }): Promise<{ task: string; kind: string; worker: string; started: boolean; note?: string }> {
  const worker = WORKER[t.kind];
  const fail = async (why: string) => {
    await plain.rpc("finish_agent_task", { p_task: t.id, p_ok: false, p_result: null, p_error: why });
    return { task: t.id, kind: t.kind, worker: worker ?? "?", started: false, note: why };
  };
  if (!worker) return await fail(`No function is set up for the task "${t.kind}"`);
  if (worker === "orchestrator") {
    const r = await runAgentTask(plain, { task_id: t.id }, TASKS);
    return { task: t.id, kind: t.kind, worker, started: r.status < 300, note: r.status < 300 ? undefined : String(r.body.error ?? r.status) };
  }
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/${worker}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-cron-secret": CRON_SECRET },
      body: JSON.stringify({ action: "task", task_id: t.id }),
      signal: AbortSignal.timeout(25000),
    });
    const text = await res.text().catch(() => "");
    if (res.ok) return { task: t.id, kind: t.kind, worker, started: true };
    if (res.status === 409) return { task: t.id, kind: t.kind, worker, started: false, note: "already handled" };
    return await fail(`The "${worker}" function answered ${res.status}${res.status === 404 ? " (is it deployed?)" : res.status === 401 ? " (is CRON_SECRET the same in every function?)" : ""}: ${text.slice(0, 160)}`);
  } catch (e) {
    // no answer in time: the worker may still be busy. It reports by itself when
    // done; if it never does, the next tick takes the task back and retries it.
    if ((e as Error).name === "TimeoutError" || (e as Error).name === "AbortError") {
      return { task: t.id, kind: t.kind, worker, started: true, note: "no quick answer; waiting for its report" };
    }
    return await fail(`Could not reach the "${worker}" function: ${(e as Error).message}`);
  }
}

async function tick(orgId: string | null) {
  const worker = `orch-${crypto.randomUUID().slice(0, 8)}`;
  let recovered = 0;
  if (!orgId) {
    // no run can last longer than Supabase allows (150 s free / 400 s paid), so 7 quiet minutes means it was stopped
    const r = await plain.rpc("recover_agent_tasks", { p_stale_minutes: 7 });
    if (r.error) throw new Error(`${r.error.message} — run 023_agents.sql`);
    recovered = r.data ?? 0;
  }
  // new companies whose website, offerings and email are all set up now start by themselves, once
  const auto = await plain.rpc("auto_start_companies", { p_org: orgId });
  if (auto.error) console.warn("automatic start skipped (run 037_shared_ai.sql):", auto.error.message);
  const planned = await plain.rpc("plan_agent_tasks", { p_org: orgId });
  if (planned.error) throw new Error(`${planned.error.message} — run 023_agents.sql`);
  const claimed = await plain.rpc("claim_agent_tasks", { p_limit: 30, p_worker: worker, p_org: orgId });
  if (claimed.error) throw new Error(claimed.error.message);
  const started = await Promise.all((claimed.data ?? []).map((t: any) => dispatch(t)));
  return { recovered, planned: planned.data ?? 0, started };
}

Deno.serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    if (isCronRequest(req, CRON_SECRET)) {
      if (body?.action === "tick") return json(await tick(null));
      if (body?.action === "task") {
        const r = await runAgentTask(plain, body, TASKS);
        return json(r.body, r.status);
      }
      return json({ error: "unknown action" }, 400);
    }
    const member = await teamUser(db, req);
    if (!member) return json({ error: "not allowed" }, 401);
    if (body?.action === "kick") {
      if (!CRON_SECRET) return json({ error: "Add the CRON_SECRET secret in Supabase first (the agents use it to call each other)." }, 400);
      return json(await tick(member.org_id));
    }
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : "server error" }, 500);
  }
}));
