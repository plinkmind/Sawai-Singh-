// PlinkMind Sales — email sending (Brevo) and call reminders
//
// Deploy:  supabase functions deploy notify --no-verify-jwt
// Secrets: BREVO_API_KEY, CRON_SECRET, SITE_URL (your Vercel address, used in alert links)
//
// Actions (POST JSON):
//   { action: "send_opportunity_email", opportunity_id, to, subject, body }  → logged-in user
//   { action: "test_email" }                                                → logged-in user; emails the alert addresses
//   { action: "reminders" }                                                 → cron; calls starting in ≤ 30 min

import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BREVO_API_KEY = Deno.env.get("BREVO_API_KEY") ?? "";
const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";
const SITE_URL = (Deno.env.get("SITE_URL") ?? "").replace(/\/$/, "");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const fmtIST = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

async function getSettings() {
  const { data } = await db.from("bot_settings").select("*").eq("id", 1).maybeSingle();
  return data ?? {};
}

const alertList = (s: Record<string, unknown>) =>
  String(s.alert_emails ?? "").split(/[,;\s]+/).map((e) => e.trim()).filter((e) => EMAIL_RE.test(e));

// Sends one email through Brevo's transactional API
async function brevo(to: string[], subject: string, text: string, s: Record<string, unknown>) {
  if (!BREVO_API_KEY) throw new Error("Email is not set up: add the BREVO_API_KEY secret in Supabase.");
  const senderEmail = String(s.sender_email ?? "");
  if (!EMAIL_RE.test(senderEmail)) throw new Error("Set a sender email (verified in Brevo) in Bot knowledge → Email & alerts.");
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: String(s.sender_name || "PlinkMind"), email: senderEmail },
      to: to.map((email) => ({ email })),
      replyTo: { email: senderEmail },
      subject,
      textContent: text,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Brevo: ${data?.message ?? res.status}`);
  return String(data?.messageId ?? "");
}

async function userEmail(req: Request): Promise<string | null> {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data } = await db.auth.getUser(token);
  return data?.user?.email ?? (data?.user ? "team" : null);
}

// ───────────── Send a message to an opportunity ─────────────
// deno-lint-ignore no-explicit-any
async function sendOpportunityEmail(body: any, sentBy: string) {
  const to = String(body.to ?? "").trim().toLowerCase();
  const subject = String(body.subject ?? "").trim().slice(0, 200);
  const text = String(body.body ?? "").trim().slice(0, 8000);
  if (!EMAIL_RE.test(to)) return { error: "Enter a valid email address." };
  if (!subject || !text) return { error: "Subject and message are required." };

  const { data: blocked } = await db.from("do_not_contact").select("email").eq("email", to).maybeSingle();
  if (blocked) return { error: `${to} asked not to be contacted. The email was not sent.` };

  const s = await getSettings();
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const { count } = await db.from("email_log").select("id", { count: "exact", head: true }).eq("kind", "opportunity").gte("created_at", start.toISOString());
  const limit = Number(s.daily_email_limit ?? 100);
  if ((count ?? 0) >= limit) return { error: `Daily limit of ${limit} emails reached. Try again tomorrow (keeps you out of spam folders).` };

  const { data: opp } = await db.from("opportunities").select("*").eq("id", body.opportunity_id).maybeSingle();
  if (!opp) return { error: "Opportunity not found." };

  const providerId = await brevo([to], subject, text, s);
  await db.from("email_log").insert({ to_email: to, subject, kind: "opportunity", opportunity_id: opp.id, sent_by: sentBy, provider_id: providerId });

  // the opportunity becomes a lead in the pipeline (or updates the one already linked)
  let leadId = opp.lead_id;
  const note = `Opportunity: ${opp.title}\n${opp.url}\nEmailed ${to} on ${fmtIST(new Date().toISOString())}`;
  if (leadId) {
    const { data: lead } = await db.from("leads").select("notes").eq("id", leadId).maybeSingle();
    await db.from("leads").update({ notes: [lead?.notes, note].filter(Boolean).join("\n") }).eq("id", leadId);
  } else {
    const { data: off } = opp.offering_id
      ? await db.from("offerings").select("name").eq("id", opp.offering_id).maybeSingle()
      : { data: null };
    const { data: lead } = await db.from("leads").insert({
      name: null, email: to, phone: opp.contact_phone, organization: null,
      offering_id: opp.offering_id, interest: off?.name ?? null, requirement: opp.title,
      stage: "new", source: "finder", score: Math.min(60, Math.round(opp.match_score / 2) + 10), notes: note,
    }).select("id").single();
    leadId = lead?.id ?? null;
  }
  await db.from("opportunities").update({ status: "contacted", sent_at: new Date().toISOString(), contact_email: to, lead_id: leadId }).eq("id", opp.id);
  return { ok: true, lead_id: leadId };
}

// ───────────── Call reminders (every 5 minutes from cron) ─────────────
async function reminders() {
  const now = Date.now();
  const { data: calls } = await db
    .from("calls")
    .select("*")
    .eq("status", "scheduled")
    .eq("reminder_sent", false)
    .gte("scheduled_at", new Date(now - 5 * 60000).toISOString())
    .lte("scheduled_at", new Date(now + 30 * 60000).toISOString());
  if (!calls?.length) return { reminded: 0 };

  const s = await getSettings();
  const to = alertList(s);
  let reminded = 0;
  for (const c of calls) {
    const mins = Math.max(0, Math.round((new Date(c.scheduled_at).getTime() - now) / 60000));
    const who = [c.name, c.organization].filter(Boolean).join(", ") || "a lead";
    const title = `Call in ${mins} min: ${who}`;
    const details = [
      `When: ${fmtIST(c.scheduled_at)} (India time)`,
      c.phone && `Phone: ${c.phone}`,
      c.email && `Email: ${c.email}`,
      c.topic && `About: ${c.topic}`,
      SITE_URL && `Open: ${SITE_URL}/calls`,
    ].filter(Boolean).join("\n");

    // mark first, so a slow email never causes a double reminder
    const { data: claimed } = await db.from("calls").update({ reminder_sent: true }).eq("id", c.id).eq("reminder_sent", false).select("id");
    if (!claimed?.length) continue;
    await db.from("alerts").insert({ kind: "call_soon", title, body: details, link: "/calls" });
    if (to.length && BREVO_API_KEY) {
      try {
        const id = await brevo(to, `⏰ ${title}`, `${title}\n\n${details}`, s);
        await db.from("email_log").insert({ to_email: to.join(","), subject: title, kind: "alert", provider_id: id });
      } catch (e) {
        console.error("reminder email failed", e);
      }
    }
    reminded++;
  }
  return { reminded };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const isCron = !!CRON_SECRET && req.headers.get("x-cron-secret") === CRON_SECRET;

    if (body?.action === "reminders") {
      if (!isCron && !(await userEmail(req))) return json({ error: "not allowed" }, 401);
      return json(await reminders());
    }

    const user = await userEmail(req);
    if (!user) return json({ error: "not allowed" }, 401);

    if (body?.action === "send_opportunity_email") {
      const r = await sendOpportunityEmail(body, user);
      return json(r, "error" in r ? 400 : 200);
    }
    if (body?.action === "test_email") {
      const s = await getSettings();
      const to = alertList(s);
      if (!to.length) return json({ error: "Add alert emails in Bot knowledge → Email & alerts first." }, 400);
      await brevo(to, "PlinkMind Sales: test alert", "Email alerts are working. You will get an email when a call is booked and 30 minutes before each call.", s);
      return json({ ok: true, sent_to: to });
    }
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : "server error" }, 500);
  }
});
