// PlinkMind Sales — Opportunity Finder
// Looks through your sources (Google Alerts / RSS feeds, Freelancer.com) for public needs that match
// your offerings, scores them, and saves the good ones to the Opportunities page.
//
// Deploy: supabase functions deploy finder --no-verify-jwt   (files: index.ts, feeds.ts, match.ts)
// Secret: CRON_SECRET (same text used in 006_schedule.sql)
//
// Actions (POST JSON):
//   { action: "run" }                       → check all active sources now (cron or a logged-in user)
//   { action: "test", kind, url?, query? }  → preview what a source would find (logged-in user)

import { createClient } from "npm:@supabase/supabase-js@2";
import { fetchFeed, fetchFreelancer, type FoundItem } from "./feeds.ts";
import { extractContacts, scoreItem } from "./match.ts";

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

// Only the scheduler (secret header) or a signed-in team member may call this
async function allowed(req: Request): Promise<boolean> {
  if (CRON_SECRET && req.headers.get("x-cron-secret") === CRON_SECRET) return true;
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  const { data } = await db.auth.getUser(token);
  return !!data?.user;
}

// deno-lint-ignore no-explicit-any
async function fetchSource(src: any): Promise<FoundItem[]> {
  if (src.kind === "freelancer") {
    if (!src.query?.trim()) throw new Error("Add search words for this Freelancer source");
    return await fetchFreelancer(src.query.trim());
  }
  if (!/^https?:\/\//i.test(src.url ?? "")) throw new Error("Add a feed address starting with https://");
  return await fetchFeed(src.url.trim());
}

// deno-lint-ignore no-explicit-any
function score(items: FoundItem[], offerings: any[], hint: string | null, minScore: number) {
  const cutoff = Date.now() - MAX_AGE_DAYS * 86400000;
  return items
    .filter((i) => !i.published_at || new Date(i.published_at).getTime() >= cutoff)
    .map((i) => {
      const m = scoreItem(i.title, i.summary, offerings, hint);
      const c = extractContacts(`${i.title} ${i.summary}`);
      return { ...i, ...m, contact_email: c.email, contact_phone: c.phone };
    })
    .filter((i) => i.offering_id && i.score >= minScore)
    .sort((a, b) => b.score - a.score);
}

async function run() {
  const [{ data: sources }, { data: offerings }, { data: s }] = await Promise.all([
    db.from("opportunity_sources").select("*").eq("active", true),
    db.from("offerings").select("id, name, category, keywords").eq("active", true),
    db.from("bot_settings").select("finder_min_score").eq("id", 1).maybeSingle(),
  ]);
  const minScore = s?.finder_min_score ?? 35;
  let added = 0;
  const report: { source: string; found: number; saved: number; error?: string }[] = [];

  for (const src of sources ?? []) {
    try {
      const items = score(await fetchSource(src), offerings ?? [], src.offering_id, minScore);
      let saved = 0;
      if (items.length) {
        const rows = items.slice(0, 40).map((i) => ({
          source_id: src.id,
          source_name: src.name,
          url: i.url.slice(0, 1000),
          title: i.title.slice(0, 300),
          summary: i.summary || null,
          published_at: i.published_at,
          offering_id: i.offering_id,
          match_score: i.score,
          matched: i.matched,
          contact_email: i.contact_email,
          contact_phone: i.contact_phone,
          budget: i.budget ?? null,
        }));
        // the same link is never saved twice (even from two sources)
        const { data, error } = await db.from("opportunities").upsert(rows, { onConflict: "url", ignoreDuplicates: true }).select("id");
        if (error) throw error;
        saved = data?.length ?? 0;
      }
      added += saved;
      await db.from("opportunity_sources").update({ last_fetched_at: new Date().toISOString(), last_found: saved, last_error: null }).eq("id", src.id);
      report.push({ source: src.name, found: items.length, saved });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await db.from("opportunity_sources").update({ last_fetched_at: new Date().toISOString(), last_error: msg.slice(0, 300) }).eq("id", src.id);
      report.push({ source: src.name, found: 0, saved: 0, error: msg });
    }
  }

  if (added > 0) {
    await db.from("alerts").insert({
      kind: "info",
      title: `${added} new ${added === 1 ? "opportunity" : "opportunities"} found`,
      body: "Open Opportunities to review and contact them.",
      link: "/opportunities",
    });
  }
  return { added, report };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!(await allowed(req))) return json({ error: "not allowed" }, 401);

  try {
    const body = await req.json().catch(() => ({}));
    if (body?.action === "run") return json(await run());

    if (body?.action === "test") {
      const [{ data: offerings }, { data: s }] = await Promise.all([
        db.from("offerings").select("id, name, category, keywords").eq("active", true),
        db.from("bot_settings").select("finder_min_score").eq("id", 1).maybeSingle(),
      ]);
      const items = await fetchSource({ kind: body.kind, url: body.url, query: body.query });
      const scored = score(items, offerings ?? [], body.offering_id ?? null, 0);
      const minScore = s?.finder_min_score ?? 35;
      return json({
        total: items.length,
        matching: scored.filter((i) => i.score >= minScore).length,
        preview: scored.slice(0, 8).map((i) => ({ title: i.title, url: i.url, score: i.score, matched: i.matched })),
      });
    }
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : "server error" }, 500);
  }
});
