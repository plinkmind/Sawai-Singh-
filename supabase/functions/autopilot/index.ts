// PlinkMind Sales — Autopilot: the AI sales bot
//
// Every 15 minutes (cron) it:
//   1. emails new opportunities that match ≥ "Autopilot min match %" and have a published business email
//   2. sends one follow-up if there is no reply, then moves silent ones to Waste
// When someone replies (Brevo inbound webhook, or the team pastes the reply in the Inbox) it:
//   reads the reply → answers (AI model or simple rules) → offers call times → books the call
//   → interested = Leads (+ alert with contact details), no = Waste (+ never emailed again)
//
// Deploy: supabase functions deploy autopilot --no-verify-jwt   (files: index.ts, brain.ts, ai.ts, extras.ts)
// Secrets: BREVO_API_KEY (or each client's own key, email.ts), CRON_SECRET, SITE_URL (same as the other functions)
//
// Actions (POST JSON):
//   { action: "run" }                                    → cron or logged-in user
//   ?action=inbound&key=<key derived from CRON_SECRET>  (Brevo webhook body)  → Brevo inbound parsing
//   { action: "add_reply", conversation_id, text }       → logged-in user pasted the client's reply
//   { action: "team_send", conversation_id, text }       → logged-in user replies by email from the Inbox
//   { action: "save_ai_key", key }  { action: "test_ai" }  { action: "connect_replies" }  → logged-in user
// deno-lint-ignore-file no-explicit-any

import { createClient } from "npm:@supabase/supabase-js@2";
import { ADMIN_ONLY, isCronRequest, type TeamUser, teamUser, validWebhookKey, webhookKey, withCors } from "./security.ts";
import { runAsOrg, runForOrgs, tenantClient } from "./tenant.ts";
import { emailKey } from "./email.ts";
import { runAgentTask, stopRequested, type TaskHandler } from "./tasks.ts";
import { deadline } from "./deadline.ts";
import { aiChat, loadAIConfig, parseJsonLoose, type AIConfig } from "./ai.ts";
import {
  addToGoogleCalendar, aiProposal, aiTemperature, b64, makeIcs, meetingLink, removeFromGoogleCalendar, ruleTemperature, templateProposal, testGoogleCalendar, type ProposalDraft, type Temp,
} from "./extras.ts";
import {
  cleanOpening, type Ctx, decide, type Decision, firstEmail, followupEmail, newPartOfReply, openingPrompt, replyPrompt, ruleReply, type Slot,
} from "./brain.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
// "db" keeps every query inside the organisation of the current request (see tenant.ts)
const plain = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const db = tenantClient(plain);
// the Brevo key for this organisation: its own, or the server's (email.ts)
const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";
const SITE_URL = (Deno.env.get("SITE_URL") ?? "").replace(/\/$/, "");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IST = 330 * 60000;
const STAGES = ["new", "qualified", "demo_booked", "proposal", "won", "lost"];
const FREE_MAIL = /@(gmail|yahoo|outlook|hotmail|rediffmail|live|icloud|proton|protonmail|aol|ymail)\./i;

const fmtIST = (ts: number) =>
  new Date(ts).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const token16 = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
const reSubject = (s: string) => (/^re:/i.test(s) ? s : `Re: ${s}`).slice(0, 200);

// ───────────── settings & knowledge ─────────────
async function getSettings(): Promise<any> {
  const { data } = await db.from("bot_settings").select("*").eq("id", 1).maybeSingle();
  return data ?? {};
}

async function loadKnowledge() {
  const [o, f] = await Promise.all([
    db.from("offerings").select("*").eq("active", true).order("created_at"),
    db.from("faqs").select("question, answer").order("created_at").limit(100),
  ]);
  return { offerings: o.data ?? [], faqs: f.data ?? [] };
}

// Next 3 free call times: Mon–Sat at the "call times" in Bot knowledge, at least 2 hours ahead
async function upcomingSlots(settings: any): Promise<Slot[]> {
  const hours = String(settings?.call_hours ?? "11:00,15:00,17:00")
    .split(",").map((x) => x.trim()).filter((x) => /^\d{1,2}:\d{2}$/.test(x)).sort();
  if (!hours.length) return [];
  const now = Date.now();
  const { data: taken } = await db.from("calls").select("scheduled_at").eq("status", "scheduled").gte("scheduled_at", new Date(now).toISOString());
  const busy = new Set((taken ?? []).map((c) => new Date(c.scheduled_at).getTime()));
  const out: Slot[] = [];
  for (let d = 0; d < 14 && out.length < 3; d++) {
    const day = new Date(now + IST + d * 86400000);
    if (day.getUTCDay() === 0) continue;
    for (const h of hours) {
      const [hh, mm] = h.split(":").map(Number);
      const ts = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hh, mm) - IST;
      if (ts < now + 2 * 3600000 || busy.has(ts)) continue;
      out.push({ iso: new Date(ts).toISOString(), label: fmtIST(ts) });
      if (out.length >= 3) break;
    }
  }
  return out;
}

// first emails only go out on working hours: Mon–Sat 9:30–18:30 India time
function workingHours(now = Date.now()) {
  const d = new Date(now + IST);
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  return d.getUTCDay() !== 0 && mins >= 570 && mins <= 1110;
}

function istMidnightIso() {
  const d = new Date(Date.now() + IST);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - IST).toISOString();
}

async function sentToday(): Promise<number> {
  const { count } = await db.from("email_log").select("id", { count: "exact", head: true })
    .in("kind", ["autopilot", "opportunity"]).gte("created_at", istMidnightIso());
  return count ?? 0;
}

// ───────────── email ─────────────
const replyAddress = (s: any, token: string) =>
  s.inbound_connected && s.reply_domain ? `r-${token}@${String(s.reply_domain).trim().toLowerCase()}` : String(s.sender_email);

const bookingLink = (token: string) => `${SITE_URL}/chat?page=opp-${token}&start=${encodeURIComponent("Book a call")}`;

async function configProblem(s: any): Promise<string | null> {
  if (!(await emailKey(db))) return "Email is not set up: add a Brevo API key (Settings → Bot knowledge → Email) or the BREVO_API_KEY secret in Supabase.";
  if (!EMAIL_RE.test(String(s.sender_email ?? ""))) return "Set a sender email (verified in Brevo) in Bot knowledge.";
  if (!SITE_URL) return "Add the SITE_URL secret in Supabase (your Vercel address), so emails can link to the chatbot.";
  return null;
}

type Attachment = { name: string; content: string }; // content = base64

async function brevoSend(s: any, o: { to: string; subject: string; text: string; replyTo: string; inReplyTo?: string | null; attachments?: Attachment[] }) {
  const testTo = String(s.autopilot_test_email ?? "").trim().toLowerCase();
  const testMode = EMAIL_RE.test(testTo);
  const to = testMode ? testTo : o.to;
  const subject = testMode ? `[TEST → ${o.to}] ${o.subject}` : o.subject;
  const payload: any = {
    sender: { name: String(s.sender_name || "Sales team"), email: String(s.sender_email) },
    to: [{ email: to }],
    replyTo: { email: o.replyTo },
    subject,
    textContent: o.text,
    ...(o.attachments?.length ? { attachment: o.attachments } : {}),
  };
  if (o.inReplyTo) payload.headers = { "In-Reply-To": o.inReplyTo, References: o.inReplyTo };
  const key = await emailKey(db);
  const post = (p: any) =>
    fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(p),
    });
  let res = await post(payload);
  if (!res.ok && payload.headers) {
    delete payload.headers; // send without threading headers rather than not at all
    res = await post(payload);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Brevo: ${data?.message ?? res.status}`);
  return { id: String(data?.messageId ?? ""), testMode };
}

async function emailTeam(s: any, subject: string, text: string, attachments?: Attachment[]) {
  const to = String(s.alert_emails ?? "").split(/[,;\s]+/).map((e) => e.trim()).filter((e) => EMAIL_RE.test(e));
  if (!(await emailKey(db)) || !to.length || !EMAIL_RE.test(String(s.sender_email ?? ""))) return;
  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": (await emailKey(db)), "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { name: s.sender_name || "Sales team", email: s.sender_email },
        to: to.map((email) => ({ email })),
        subject: subject.slice(0, 200),
        textContent: text,
        ...(attachments?.length ? { attachment: attachments } : {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) await db.from("email_log").insert({ to_email: to.join(","), subject: subject.slice(0, 200), kind: "alert", provider_id: String(data?.messageId ?? "") });
  } catch (e) {
    console.error("team email failed", e);
  }
}

async function alert(s: any, kind: string, title: string, body: string, link: string, email = false, attachments?: Attachment[]) {
  await db.from("alerts").insert({ kind, title: title.slice(0, 200), body, link });
  if (email) await emailTeam(s, title, `${title}\n\n${body}${SITE_URL ? `\n\nOpen: ${SITE_URL}${link}` : ""}`, attachments);
}

async function addMessage(convId: string, role: string, content: string, meta: any = null) {
  await db.from("messages").insert({ conversation_id: convId, role, content, meta });
  await db.from("conversations").update({ last_message_at: new Date(Date.now()).toISOString(), ...(role === "visitor" ? { unread: true } : {}) }).eq("id", convId);
}

function ctxFor(s: any, k: any, opp: any, slots: Slot[], history: any[], phoneKnown: boolean, token: string): Ctx {
  return {
    settings: s,
    offerings: k.offerings,
    faqs: k.faqs,
    opp: { title: opp?.title ?? "your requirement", url: opp?.url ?? "", summary: opp?.summary, kind: opp?.kind ?? null, org: opp?.org_name ?? null, contactName: opp?.contact_name ?? null },
    offering: k.offerings.find((o: any) => o.id === opp?.offering_id) ?? null,
    slots,
    history,
    phoneKnown,
    bookingLink: bookingLink(token),
  };
}

// ───────────── 1. contact new opportunities ─────────────
async function contactNew(s: any, k: any, ai: AIConfig | null, budget: { left: number }, out: any) {
  const min = Number(s.autopilot_min_score ?? 50);
  const { data: opps } = await db.from("opportunities").select("*")
    .eq("status", "new").is("bot_stage", null).gte("match_score", min).eq("auto_contact", true)
    .order("match_score", { ascending: false }).order("created_at", { ascending: false }).limit(60);

  let perRun = Math.min(5, budget.left);
  const dl = deadline(); // stop before Supabase's time limit; the rest go out on the next run
  for (const opp of opps ?? []) {
    const email = String(opp.contact_email ?? "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      await db.from("opportunities").update({ bot_stage: "no_email" }).eq("id", opp.id);
      out.no_email++;
      continue;
    }
    // organisations from the Client Finder: only checked (verified) addresses are emailed by the bot
    if (opp.kind === "prospect" && !["verified", "domain_ok"].includes(opp.email_status)) {
      await db.from("opportunities").update({ bot_stage: "unverified" }).eq("id", opp.id);
      out.unverified = (out.unverified ?? 0) + 1;
      continue;
    }
    if (perRun <= 0) break;
    if (!dl.enough(45000)) { out.time_limit = true; break; }
    if (await stopRequested()) { out.stopped = true; break; } // an admin pressed Pause / Stop

    const { data: blocked } = await db.from("do_not_contact").select("email").eq("email", email).maybeSingle();
    if (blocked) {
      await db.from("opportunities").update({ status: "waste", bot_stage: "waste", waste_reason: "On the do-not-contact list" }).eq("id", opp.id);
      out.wasted++;
      continue;
    }
    // already talking to this address → keep one conversation, the team decides
    const { data: existing } = await db.from("conversations").select("id").eq("channel", "email").eq("contact_email", email).limit(1).maybeSingle();
    if (existing) {
      await db.from("opportunities").update({ status: "contacted", bot_stage: "human", conversation_id: existing.id }).eq("id", opp.id);
      continue;
    }

    // claim it, so two runs never email the same opportunity
    const { data: claimed } = await db.from("opportunities").update({ bot_stage: "sending" }).eq("id", opp.id).is("bot_stage", null).select("id");
    if (!claimed?.length) continue;

    const token = token16();
    const ctx = ctxFor(s, k, opp, [], [], !!opp.contact_phone, token);
    let opening: string | null = null;
    if (ai) {
      try {
        opening = cleanOpening(await aiChat(ai, openingPrompt(ctx), { maxTokens: 120, timeoutMs: 30000 }));
      } catch (e) {
        out.ai_error = (e as Error).message;
      }
    }
    const mail = firstEmail(ctx, opening);

    const { data: conv, error: convErr } = await db.from("conversations").insert({
      visitor_id: `email-${token}`, channel: "email", status: "bot", opportunity_id: opp.id, contact_email: email,
      email_token: token, email_subject: mail.subject, page_url: opp.url, unread: false, lead_id: opp.lead_id ?? null, bot_state: {},
    }).select().single();
    if (convErr) {
      await db.from("opportunities").update({ bot_stage: null }).eq("id", opp.id);
      out.errors.push(convErr.message);
      continue;
    }

    try {
      const sent = await brevoSend(s, { to: email, subject: mail.subject, text: mail.text, replyTo: replyAddress(s, token) });
      await addMessage(conv.id, "bot", mail.text, { email: true, subject: mail.subject, test: sent.testMode || undefined });
      await db.from("conversations").update({ last_email_id: sent.id || null, unread: false }).eq("id", conv.id);
      await logEmail({ to_email: email, subject: mail.subject, kind: "autopilot", step: "first", opportunity_id: opp.id, sent_by: "autopilot", provider_id: sent.id });
      const now = new Date(Date.now()).toISOString();
      await db.from("opportunities").update({ status: "contacted", bot_stage: "emailed", conversation_id: conv.id, sent_at: now, bot_last_at: now, followups: 0 }).eq("id", opp.id);
      out.emailed++;
      perRun--;
      budget.left--;
    } catch (e) {
      await db.from("conversations").delete().eq("id", conv.id);
      await db.from("opportunities").update({ bot_stage: null }).eq("id", opp.id);
      out.errors.push((e as Error).message);
      break; // usually a settings problem: stop instead of failing on every opportunity
    }
  }
}

// ───────────── 2. follow-ups and silent ones ─────────────
async function followUps(s: any, k: any, budget: { left: number }, out: any) {
  const days = Math.max(1, Number(s.followup_days ?? 3));
  const max = Math.max(0, Number(s.max_followups ?? 1));
  const { data: opps } = await db.from("opportunities").select("*").eq("bot_stage", "emailed")
    .lt("bot_last_at", new Date(Date.now() - days * 86400000).toISOString()).order("bot_last_at").limit(60);

  const dl = deadline();
  for (const opp of opps ?? []) {
    if (!dl.enough(40000)) { out.time_limit = true; break; }
    if (await stopRequested()) { out.stopped = true; break; } // an admin pressed Pause / Stop
    const { data: conv } = await db.from("conversations").select("*").eq("id", opp.conversation_id).maybeSingle();
    if (!conv) {
      await db.from("opportunities").update({ bot_stage: "human" }).eq("id", opp.id);
      continue;
    }
    if ((opp.followups ?? 0) >= max) {
      await db.from("opportunities").update({
        status: "waste", bot_stage: "waste", waste_reason: `No reply after ${(opp.followups ?? 0) + 1} email${opp.followups ? "s" : ""}`,
      }).eq("id", opp.id);
      await db.from("conversations").update({ status: "closed", outcome: "waste" }).eq("id", conv.id);
      out.wasted++;
      continue;
    }
    if (!workingHours() || budget.left <= 0) continue;

    const { data: claimed } = await db.from("opportunities").update({ followups: (opp.followups ?? 0) + 1, bot_last_at: new Date(Date.now()).toISOString() })
      .eq("id", opp.id).eq("followups", opp.followups ?? 0).eq("bot_stage", "emailed").select("id");
    if (!claimed?.length) continue;

    const ctx = ctxFor(s, k, opp, [], [], !!opp.contact_phone, conv.email_token);
    const text = followupEmail(ctx);
    const subject = reSubject(conv.email_subject ?? opp.title);
    try {
      const sent = await brevoSend(s, { to: conv.contact_email, subject, text, replyTo: replyAddress(s, conv.email_token), inReplyTo: conv.last_email_id });
      await addMessage(conv.id, "bot", text, { email: true, subject, followup: true });
      await db.from("conversations").update({ unread: false }).eq("id", conv.id);
      await logEmail({ to_email: conv.contact_email, subject, kind: "autopilot", step: "followup", opportunity_id: opp.id, sent_by: "autopilot", provider_id: sent.id });
      out.followups++;
      budget.left--;
    } catch (e) {
      await db.from("opportunities").update({ followups: opp.followups ?? 0 }).eq("id", opp.id);
      out.errors.push((e as Error).message);
      break;
    }
  }
}

async function run() {
  const s = await getSettings();
  if (!s.autopilot_on) return { off: true, message: "Autopilot is switched off (Bot knowledge → Autopilot)." };
  const problem = await configProblem(s);
  if (problem) return { error: problem };

  const k = await loadKnowledge();
  const ai = await loadAIConfig(db).catch(() => null);
  const out: any = { emailed: 0, followups: 0, wasted: 0, no_email: 0, errors: [] as string[], working_hours: workingHours() };
  const budget = { left: Math.max(0, Number(s.autopilot_daily_limit ?? 20) - (await sentToday())) };

  await followUps(s, k, budget, out);
  if (out.working_hours) await contactNew(s, k, ai, budget, out);
  else {
    // outside working hours: still mark the ones without an email, so the team sees them
    const { data } = await db.from("opportunities").update({ bot_stage: "no_email" })
      .eq("status", "new").is("bot_stage", null).is("contact_email", null).gte("match_score", Number(s.autopilot_min_score ?? 50)).select("id");
    out.no_email += data?.length ?? 0;
  }
  out.daily_left = budget.left;

  if (out.emailed || out.followups) {
    const test = EMAIL_RE.test(String(s.autopilot_test_email ?? "")) ? " (test mode: sent to your test address)" : "";
    await alert(s, "info", `Bot emailed ${out.emailed} new ${out.emailed === 1 ? "opportunity" : "opportunities"}${out.followups ? ` and sent ${out.followups} follow-up${out.followups > 1 ? "s" : ""}` : ""}${test}`,
      "The bot will reply when they answer. See Opportunities → Bot talking.", "/opportunities");
  }
  if (out.errors.length) {
    await alert(s, "info", "Autopilot could not send some emails", out.errors.slice(0, 3).join("\n"), "/knowledge");
  }
  return out;
}

// ───────────── leads & calls ─────────────
async function saveLead(conv: any, opp: any, d: Decision, stage: string, k: any) {
  const leadId = conv.lead_id ?? opp?.lead_id ?? null;
  const { data: existing } = leadId ? await db.from("leads").select("*").eq("id", leadId).maybeSingle() : { data: null };
  const off = k.offerings.find((o: any) => o.id === opp?.offering_id);
  const email = String(conv.contact_email ?? "");
  const orgFromEmail = email && !FREE_MAIL.test(email) ? email.split("@")[1] : null;
  const note = `Bot (${d.by === "ai" ? "AI" : "rules"}): ${d.summary || d.intent}`;

  const patch: any = {};
  if (d.name && !existing?.name) patch.name = d.name;
  if (d.phone && !existing?.phone) patch.phone = d.phone;
  if (email && !existing?.email) patch.email = email;
  if ((d.organization || orgFromEmail) && !existing?.organization) patch.organization = d.organization || orgFromEmail;
  const cur = existing?.stage ?? "new";
  if (cur !== "lost" && STAGES.indexOf(stage) > STAGES.indexOf(cur)) patch.stage = stage;
  patch.score = Math.max(existing?.score ?? 0, stage === "demo_booked" ? 85 : 70);
  patch.notes = [existing?.notes, note].filter(Boolean).join("\n").slice(-4000);

  if (existing) {
    const { data } = await db.from("leads").update(patch).eq("id", existing.id).select().single();
    return { lead: data ?? existing, created: false };
  }
  const { data, error } = await db.from("leads").insert({
    ...patch,
    stage: patch.stage ?? stage,
    offering_id: opp?.offering_id ?? null,
    interest: off?.name ?? null,
    requirement: opp?.title ?? null,
    source: "finder",
    notes: [`Opportunity: ${opp?.title ?? ""}`, opp?.url, note].filter(Boolean).join("\n"),
  }).select().single();
  if (error) throw error;
  await db.from("conversations").update({ lead_id: data.id }).eq("id", conv.id);
  if (opp) await db.from("opportunities").update({ lead_id: data.id }).eq("id", opp.id);
  conv.lead_id = data.id;
  return { lead: data, created: true };
}

function contactCard(lead: any, conv: any, opp: any) {
  return [
    lead?.name && `Name: ${lead.name}`,
    lead?.organization && `Organisation: ${lead.organization}`,
    `Email: ${conv.contact_email}`,
    lead?.phone && `Phone: ${lead.phone}`,
    opp?.title && `About: ${opp.title}`,
    opp?.url && `Source: ${opp.url}`,
  ].filter(Boolean).join("\n");
}

// ───────────── 3. a reply arrived ─────────────
async function handleReply(conv: any, raw: { text: string; subject: string; messageId?: string | null; from?: string | null }) {
  const s = await getSettings();
  const k = await loadKnowledge();
  const { data: opp } = conv.opportunity_id ? await db.from("opportunities").select("*").eq("id", conv.opportunity_id).maybeSingle() : { data: null };
  const text = newPartOfReply(raw.text) || String(raw.text ?? "").trim().slice(0, 4000);
  if (!text) return { ignored: "empty" };

  await addMessage(conv.id, "visitor", text, { email: true, subject: raw.subject || undefined });
  if (raw.messageId) await db.from("conversations").update({ last_email_id: raw.messageId }).eq("id", conv.id);
  const link = `/inbox?c=${conv.id}`;
  const who = conv.contact_email;

  // the team is handling it → just tell them
  if (conv.status !== "bot") {
    if (opp && opp.bot_stage === "emailed") await db.from("opportunities").update({ bot_stage: "human" }).eq("id", opp.id);
    await alert(s, "info", `New email reply from ${who}`, text.slice(0, 300), link, true);
    return { handled_by: "team" };
  }
  // someone other than the address we wrote to → the team checks it
  const testTo = String(s.autopilot_test_email ?? "").trim().toLowerCase();
  const from = String(raw.from ?? "").toLowerCase();
  const knownSender = !from || from === who || from === testTo || from.split("@")[1] === String(who).split("@")[1];

  const { data: hist } = await db.from("messages").select("role, content").eq("conversation_id", conv.id).order("created_at");
  const history = (hist ?? []).slice(0, -1);
  const botTurns = history.filter((m: any) => m.role === "bot").length;

  // offered times still valid? otherwise fresh ones
  const fresh = await upcomingSlots(s);
  const offered: Slot[] = (conv.bot_state?.slots ?? []).filter((x: Slot) => new Date(x.iso).getTime() > Date.now() + 3600000);
  const slots = offered.length ? offered : fresh;
  const { data: lead0 } = conv.lead_id ? await db.from("leads").select("phone").eq("id", conv.lead_id).maybeSingle() : { data: null };
  const ctx = ctxFor(s, k, opp, slots, history, !!(lead0?.phone || opp?.contact_phone), conv.email_token);

  let aiRaw: any = null;
  let aiError = "";
  const ai = await loadAIConfig(db).catch(() => null);
  if (ai) {
    try {
      aiRaw = parseJsonLoose(await aiChat(ai, replyPrompt(ctx, text), { json: true, maxTokens: 700 }));
      if (!aiRaw) aiError = "The AI answer was not in the expected format.";
    } catch (e) {
      aiError = (e as Error).message;
    }
  }
  const d = decide(text, raw.subject ?? "", ctx, aiRaw);
  if (!knownSender && !["bounce", "auto_reply"].includes(d.intent)) d.intent = "human";
  if (botTurns >= 6 && !["bounce", "auto_reply", "unsubscribe", "not_interested", "book"].includes(d.intent)) d.intent = "human";

  const closeAsWaste = async (reason: string, block: boolean) => {
    if (block && who) await db.from("do_not_contact").upsert({ email: who, reason: reason.slice(0, 300) });
    if (opp) await db.from("opportunities").update({ status: "waste", bot_stage: "waste", waste_reason: reason.slice(0, 300) }).eq("id", opp.id);
    await db.from("conversations").update({ status: "closed", outcome: "waste" }).eq("id", conv.id);
    if (conv.lead_id) await db.from("leads").update({ stage: "lost" }).eq("id", conv.lead_id).neq("stage", "won");
  };
  const send = async (reply: string, attachments?: Attachment[]) => {
    if (!reply) return;
    const subject = reSubject(raw.subject || conv.email_subject || "Your requirement");
    const sent = await brevoSend(s, { to: who, subject, text: reply, replyTo: replyAddress(s, conv.email_token), inReplyTo: raw.messageId ?? conv.last_email_id, attachments });
    await addMessage(conv.id, "bot", reply, { email: true, subject, by: d.by });
    await db.from("conversations").update({ unread: d.intent === "human" }).eq("id", conv.id);
    await logEmail({ to_email: who, subject, kind: "autopilot", step: "reply", opportunity_id: opp?.id ?? null, sent_by: "autopilot", provider_id: sent.id });
  };
  const setOpp = (patch: any) => (opp ? db.from("opportunities").update({ bot_last_at: new Date(Date.now()).toISOString(), ...patch }).eq("id", opp.id) : Promise.resolve());

  switch (d.intent) {
    case "auto_reply":
      return { intent: d.intent, note: "out-of-office reply, still waiting" };
    case "bounce":
      await closeAsWaste("Email address doesn't work (bounced)", false);
      return { intent: d.intent };
    case "unsubscribe":
      await closeAsWaste("Asked not to be contacted", true);
      return { intent: d.intent };
    case "not_interested":
      await send(d.reply);
      await closeAsWaste(`Not interested${d.summary ? `: ${d.summary}` : ""}`, true);
      await alert(s, "info", `Not interested: ${who}`, `${opp?.title ?? ""}\nMoved to Waste.`, "/opportunities");
      return { intent: d.intent };
    case "book": {
      const slot = slots[d.slotIndex ?? -1];
      const { data: clash } = slot ? await db.from("calls").select("id").eq("status", "scheduled").eq("scheduled_at", slot.iso).limit(1) : { data: [1] };
      if (!slot || clash?.length) {
        // that time was just taken → offer fresh times
        d.intent = "interested";
        ctx.slots = fresh;
        d.reply = `Sorry, that time was just booked. ${ruleReply("interested", ctx, { phone: d.phone })}`;
        break;
      }
      const { lead } = await saveLead(conv, opp, d, "demo_booked", k);
      const off = k.offerings.find((o: any) => o.id === opp?.offering_id);
      const topic = [off?.name, opp?.title].filter(Boolean).join(" · ").slice(0, 300) || null;
      const meet = meetingLink(s.meeting_link_base, token16());
      const { data: callRow } = await db.from("calls").insert({
        lead_id: lead.id, conversation_id: conv.id, name: lead.name, phone: lead.phone, email: who, organization: lead.organization,
        topic, scheduled_at: slot.iso, requested_time: slot.label, status: "scheduled", booked_via: "autopilot", meet_url: meet,
      }).select().single();
      if (callRow) await addToGoogleCalendar(db, callRow, s).catch((e) => console.error("calendar", e));
      // calendar invite for the client and the team (opens in Google / Outlook / Apple calendar)
      const ics = makeIcs({
        uid: `${conv.id}-${slot.iso}`, startIso: slot.iso, minutes: 30,
        title: `${s.company_name || "our company"} × ${lead.organization || lead.name || "call"}`,
        description: `Call about: ${topic ?? "your requirement"}${lead.phone ? `\nPhone: ${lead.phone}` : ""}`,
        url: meet, organizer: String(s.sender_email), attendee: who, company: s.company_name,
      });
      const invite = [{ name: "invite.ics", content: b64(ics) }];
      const sig = d.reply.lastIndexOf("\nRegards");
      const linkLine = meet ? `\nVideo call link (or we'll phone you): ${meet}\nA calendar invite is attached.\n` : "\nA calendar invite is attached.\n";
      const reply = sig > 0 ? `${d.reply.slice(0, sig)}${linkLine}${d.reply.slice(sig)}` : `${d.reply}\n${linkLine}`;
      await send(reply, invite);
      await setOpp({ bot_stage: "lead" });
      // deal done: the team handles it from here
      await db.from("conversations").update({ status: "human", outcome: "lead", bot_state: { slots: [] } }).eq("id", conv.id);
      await alert(s, "call_booked", `🎯 Bot booked a call: ${lead.name || lead.organization || who}`,
        `When: ${slot.label} (India time)${meet ? `\nVideo link: ${meet}` : ""}\n${contactCard(lead, conv, opp)}`, "/calls", true, invite);
      return { intent: "book", lead_id: lead.id };
    }
  }

  if (d.intent === "interested") {
    const { lead, created } = await saveLead(conv, opp, d, "qualified", k);
    if (d.requestedTime) {
      await db.from("calls").insert({
        lead_id: lead.id, conversation_id: conv.id, name: lead.name, phone: lead.phone, email: who, organization: lead.organization,
        topic: opp?.title?.slice(0, 300) ?? null, scheduled_at: null, requested_time: d.requestedTime, status: "requested", booked_via: "autopilot",
      });
    }
    await send(d.reply);
    await setOpp({ bot_stage: "lead" });
    await db.from("conversations").update({ outcome: "lead", bot_state: { slots: ctx.slots }, ...(d.requestedTime ? { status: "human" } : {}) }).eq("id", conv.id);
    if (created || d.requestedTime) {
      await alert(s, "call_booked",
        d.requestedTime ? `📞 Call requested by ${lead.name || lead.organization || who}` : `🔥 Interested lead: ${lead.name || lead.organization || who}`,
        `${d.requestedTime ? `Asked for: ${d.requestedTime} — set the time in Calls\n` : "The bot offered call times.\n"}${contactCard(lead, conv, opp)}`,
        d.requestedTime ? "/calls" : link, true);
    }
    return { intent: d.intent, lead_id: lead.id, by: d.by, ai_error: aiError || undefined };
  }

  if (d.intent === "question") {
    await send(d.reply);
    await setOpp({ bot_stage: "talking" });
    await db.from("conversations").update({ bot_state: { slots: ctx.slots } }).eq("id", conv.id);
    return { intent: d.intent, by: d.by };
  }

  // human / other → holding reply, the team takes over
  await send(d.reply);
  await setOpp({ bot_stage: "human" });
  await db.from("conversations").update({ status: "human", outcome: "human" }).eq("id", conv.id);
  await alert(s, "info", `Bot needs you: ${who} replied`, `${text.slice(0, 400)}${aiError ? `\n\n(AI: ${aiError})` : ""}`, link, true);
  return { intent: "human", by: d.by, ai_error: aiError || undefined };
}

// ───────────── Brevo inbound webhook ─────────────
// A reply arrives without a login, so first find WHICH organisation's conversation
// it answers (by the token in the reply address), then handle it inside that organisation.
async function inbound(body: any) {
  const results: any[] = [];
  for (const item of (body?.items ?? []).slice(0, 20)) {
    const addrs = [
      ...(item.Recipients ?? []).map((x: any) => (typeof x === "string" ? x : x?.Address)),
      ...(item.To ?? []).map((x: any) => x?.Address),
      ...(item.Cc ?? []).map((x: any) => x?.Address),
    ].filter(Boolean).map((x: string) => x.toLowerCase());
    const token = addrs.map((a) => a.match(/^r-([a-f0-9]{16})@/)?.[1]).find(Boolean);
    const from = String(item.From?.Address ?? "").toLowerCase();
    if (Number(item.SpamScore ?? item.Spam?.Score ?? 0) >= 5) {
      results.push({ skipped: "spam" });
      continue;
    }
    let ref: { id: string; org_id: string } | null = null;
    if (token) ref = (await plain.from("conversations").select("id, org_id").eq("email_token", token).maybeSingle()).data;
    if (!ref && from) {
      // no token: only when exactly ONE organisation is talking to this address (never guess between two)
      const { data: cands } = await plain.from("conversations").select("id, org_id").eq("channel", "email").eq("contact_email", from)
        .order("last_message_at", { ascending: false }).limit(20);
      const orgs = new Set((cands ?? []).map((c: any) => c.org_id));
      if (orgs.size === 1) ref = cands![0];
    }
    if (!ref) {
      console.warn(`[inbound] reply from ${from || "unknown"} matches no conversation; ignored`);
      results.push({ skipped: "no conversation" });
      continue;
    }
    const found = ref;
    results.push(await runAsOrg(found.org_id, async () => {
      const s = await getSettings();
      const { data: conv } = await db.from("conversations").select("*").eq("id", found.id).maybeSingle();
      if (!conv) return { skipped: "no conversation" };
      const text = String(item.ExtractedMarkdownMessage || item.RawTextBody || "").trim();
      try {
        return await handleReply(conv, { text, subject: String(item.Subject ?? ""), messageId: item.MessageId ?? null, from });
      } catch (e) {
        console.error(e);
        await db.from("conversations").update({ status: "human" }).eq("id", conv.id);
        await alert(s, "info", `Reply from ${conv.contact_email} needs you`, `The bot hit a problem: ${(e as Error).message}`, `/inbox?c=${conv.id}`, true);
        return { error: (e as Error).message };
      }
    }));
  }
  return { results };
}

// ───────────── team actions ─────────────
async function teamSend(body: any, user: string) {
  const text = String(body.text ?? "").trim().slice(0, 8000);
  if (!text) return { error: "Write a message first." };
  const { data: conv } = await db.from("conversations").select("*").eq("id", body.conversation_id).maybeSingle();
  if (!conv || conv.channel !== "email") return { error: "This is not an email conversation." };
  const s = await getSettings();
  const problem = await configProblem(s);
  if (problem) return { error: problem };
  const { data: blocked } = await db.from("do_not_contact").select("email").eq("email", conv.contact_email).maybeSingle();
  if (blocked) return { error: `${conv.contact_email} asked not to be contacted.` };
  const subject = reSubject(conv.email_subject ?? "Your requirement");
  const sent = await brevoSend(s, { to: conv.contact_email, subject, text, replyTo: replyAddress(s, conv.email_token), inReplyTo: conv.last_email_id });
  await db.from("messages").insert({ conversation_id: conv.id, role: "agent", content: text, meta: { email: true, subject, by: user } });
  await db.from("conversations").update({ status: "human", unread: false, last_message_at: new Date(Date.now()).toISOString() }).eq("id", conv.id);
  await logEmail({ to_email: conv.contact_email, subject, kind: "autopilot", step: "manual", opportunity_id: conv.opportunity_id, sent_by: user, provider_id: sent.id });
  return { ok: true, test_mode: sent.testMode };
}

async function testAI() {
  const ai = await loadAIConfig(db);
  if (!ai) return { error: "Set the AI address and model name first, then Save settings." };
  const s = await getSettings();
  const k = await loadKnowledge();
  const t0 = Date.now();
  const slots = await upcomingSlots(s);
  const ctx = ctxFor(s, k, { title: "Requirement of VR lab for 20 schools", url: "https://example.org/tender", summary: "District education office invites quotes for VR labs.", offering_id: k.offerings[0]?.id }, slots, [], false, "0000000000000000");
  const sample = "Hi, yes we are interested. Can you tell me what is included and can we talk this week?";
  const raw = await aiChat(ai, replyPrompt(ctx, sample), { json: true, maxTokens: 700 });
  const parsed = parseJsonLoose(raw);
  const d = decide(sample, "Re: Regarding your requirement", ctx, parsed);
  return {
    ok: true,
    seconds: Math.round((Date.now() - t0) / 100) / 10,
    sample_reply_from_client: sample,
    understood_as: d.intent,
    bot_would_answer: d.reply,
    used: d.by === "ai" ? "AI answer" : parsed ? "AI answer was not safe to send, used the fixed text" : "AI answer was not valid JSON, used the fixed text",
  };
}

async function connectReplies() {
  const s = await getSettings();
  const domain = String(s.reply_domain ?? "").trim().toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) return { error: "Enter a reply domain first, e.g. reply.plinkmind.world, and Save settings." };
  if (!(await emailKey(db))) return { error: "Add a Brevo API key first (Settings → Bot knowledge → Email)." };
  if (!CRON_SECRET) return { error: "Add the CRON_SECRET secret in Supabase first." };
  const url = `${SUPABASE_URL}/functions/v1/autopilot?action=inbound&key=${await webhookKey(CRON_SECRET, "inbound")}`;
  const res = await fetch("https://api.brevo.com/v3/webhooks", {
    method: "POST",
    headers: { "api-key": (await emailKey(db)), "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ type: "inbound", events: ["inboundEmailProcessed"], url, domain, description: "PlinkMind Sales autopilot replies" }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !/already exist/i.test(String(data?.message ?? ""))) {
    return { error: `Brevo: ${data?.message ?? res.status}. Check that your Brevo plan includes inbound parsing and that the MX records for ${domain} are added.` };
  }
  await db.from("bot_settings").update({ inbound_connected: true }).eq("id", 1);
  return { ok: true, domain };
}

// ───────────── AI lead temperature: hot / warm / cold + next step ─────────────
async function scoreLeads(ids: string[] | null) {
  const s = await getSettings();
  const ai = await loadAIConfig(db).catch(() => null);
  let q = db.from("leads").select("*").not("stage", "in", "(won,lost)").order("updated_at", { ascending: false }).limit(ids?.length ? 50 : 25);
  if (ids?.length) q = q.in("id", ids.slice(0, 50));
  else q = q.or(`ai_scored_at.is.null,ai_scored_at.lt.${new Date(Date.now() - 86400000).toISOString()}`);
  const { data: leads } = await q;
  let scored = 0;
  let aiUsed = 0;
  const dl = deadline();
  for (const lead of leads ?? []) {
    if (!dl.enough(35000)) break; // the rest are scored on the next run
    const { data: conv } = await db.from("conversations").select("id, last_message_at").eq("lead_id", lead.id).order("last_message_at", { ascending: false }).limit(1).maybeSingle();
    let history = "";
    if (conv) {
      const { data: msgs } = await db.from("messages").select("role, content").eq("conversation_id", conv.id).order("created_at", { ascending: false }).limit(8);
      history = (msgs ?? []).reverse().map((m: any) => `${m.role === "visitor" ? "Client" : "Us"}: ${String(m.content).slice(0, 400)}`).join("\n");
    }
    const last = [lead.updated_at, conv?.last_message_at].filter(Boolean).sort().at(-1) ?? null;
    let t: Temp | null = null;
    if (ai && aiUsed < 20) {
      try { t = await aiTemperature(ai, lead, history, s.company_name || "our company"); aiUsed++; } catch { /* rules below */ }
    }
    t = t ?? ruleTemperature(lead, last);
    const patch: any = { temperature: t.temperature, ai_note: t.note, ai_scored_at: new Date(Date.now()).toISOString() };
    if (!lead.next_step && t.next_step) patch.next_step = t.next_step;
    await db.from("leads").update(patch).eq("id", lead.id);
    scored++;
  }
  return { scored, ai: aiUsed };
}

// ───────────── Proposal draft for a lead ─────────────
async function draftProposal(leadId: string) {
  const { data: lead } = await db.from("leads").select("*").eq("id", leadId).maybeSingle();
  if (!lead) return { error: "Lead not found." };
  const s = await getSettings();
  const k = await loadKnowledge();
  const offering = k.offerings.find((o: any) => o.id === lead.offering_id) ?? null;
  const ai = await loadAIConfig(db).catch(() => null);
  let draft: ProposalDraft | null = null;
  if (ai) { try { draft = await aiProposal(ai, lead, offering, s, k.faqs); } catch { /* template below */ } }
  return { draft: draft ?? templateProposal(lead, offering, s.company_name || "our company"), offering, settings: { company_name: s.company_name, website: s.website, contact_phone: s.contact_phone, contact_email: s.contact_email || s.sender_email } };
}

// ───────────── Email open / click / bounce tracking (Brevo webhook) ─────────────
async function brevoEvent(body: any) {
  const events = Array.isArray(body) ? body : [body];
  let done = 0;
  for (const ev of events.slice(0, 50)) {
    const id = String(ev?.["message-id"] ?? ev?.messageId ?? "").trim();
    const kind = String(ev?.event ?? "").toLowerCase();
    if (!id) continue;
    const ids = [id, id.replace(/^<|>$/g, ""), `<${id.replace(/^<|>$/g, "")}>`];
    // the event has no login: the email's own log row says which organisation it belongs to
    const { data: logs } = await plain.from("email_log").select("id, org_id, opportunity_id, opened_at, to_email").in("provider_id", ids).limit(5);
    for (const log of logs ?? []) await runAsOrg(log.org_id, async () => {
      const now = new Date(Date.now()).toISOString();
      if (["opened", "unique_opened", "proxy_open", "unique_proxy_open", "click"].includes(kind)) {
        await db.from("email_log").update(kind === "click" ? { clicked_at: now, opened_at: log.opened_at ?? now } : { opened_at: log.opened_at ?? now }).eq("id", log.id);
        if (log.opportunity_id) await db.from("opportunities").update({ opened_at: now }).eq("id", log.opportunity_id).is("opened_at", null);
      }
      if (["hard_bounce", "hardbounce", "invalid_email", "blocked"].includes(kind)) {
        await db.from("email_log").update({ bounced: true }).eq("id", log.id);
        if (log.opportunity_id) {
          await db.from("opportunities").update({ status: "waste", bot_stage: "waste", waste_reason: "Email address doesn't work (bounced)" })
            .eq("id", log.opportunity_id).in("bot_stage", ["emailed", "sending"]);
        }
      }
      done++;
    });
  }
  return { ok: true, updated: done };
}

async function connectTracking() {
  if (!(await emailKey(db))) return { error: "Add a Brevo API key first (Settings → Bot knowledge → Email)." };
  if (!CRON_SECRET) return { error: "Add the CRON_SECRET secret in Supabase first." };
  const url = `${SUPABASE_URL}/functions/v1/autopilot?action=brevo_event&key=${await webhookKey(CRON_SECRET, "brevo_event")}`;
  const res = await fetch("https://api.brevo.com/v3/webhooks", {
    method: "POST",
    headers: { "api-key": (await emailKey(db)), "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ type: "transactional", events: ["opened", "click", "hardBounce", "invalid"], url, description: "PlinkMind Sales email tracking" }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !/already exist/i.test(String(data?.message ?? ""))) return { error: `Brevo: ${data?.message ?? res.status}` };
  await db.from("bot_settings").update({ tracking_connected: true }).eq("id", 1);
  return { ok: true };
}

// Every sent sales email is logged with its step (first | followup | reply | manual)
// for Email performance. If 021_email_performance.sql isn't run yet, it's logged without the step.
// deno-lint-ignore no-explicit-any
async function logEmail(row: Record<string, any>) {
  const { error } = await db.from("email_log").insert(row);
  if (error && /step/i.test(error.message)) {
    const { step: _step, ...rest } = row;
    await db.from("email_log").insert(rest);
  }
}

// changes to setup that only an admin may make
const ADMIN_ACTIONS = new Set(["save_ai_key", "save_secret", "connect_tracking", "connect_replies", "test_calendar"]);

Deno.serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const q = new URL(req.url).searchParams;
    const body = await req.json().catch(() => ({}));

    // Brevo inbound parsing (secret in the webhook address)
    if (q.get("action") === "inbound") {
      if (!(await validWebhookKey(q.get("key"), CRON_SECRET, "inbound"))) return json({ error: "not allowed" }, 401);
      const work = inbound(body).catch((e) => console.error("inbound", e));
      if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) {
        EdgeRuntime.waitUntil(work); // answer Brevo at once; the AI may take a while
        return json({ ok: true });
      }
      return json(await work);
    }
    // Brevo email events: opened, clicked, bounced
    if (q.get("action") === "brevo_event") {
      if (!(await validWebhookKey(q.get("key"), CRON_SECRET, "brevo_event"))) return json({ error: "not allowed" }, 401);
      return json(await brevoEvent(body));
    }

    const isCron = isCronRequest(req, CRON_SECRET);
    if (isCron) {
      if (body?.action === "task") {
        const r = await runAgentTask(plain, body, TASKS);
        return json(r.body, r.status);
      }
      // a schedule call without an organisation = every organisation, one after the other
      if (body?.action === "run") return json(await runForOrgs(plain, body.org_id, () => run()));
      if (body?.action === "score_leads") return json(await runForOrgs(plain, body.org_id, () => scoreLeads(null)));
      return json({ error: "unknown action" }, 400);
    }

    const member = await teamUser(db, req);
    if (!member) return json({ error: "not allowed" }, 401);
    if (ADMIN_ACTIONS.has(body?.action) && member.role !== "admin") return json({ error: ADMIN_ONLY }, 403);
    return await runAsOrg(member.org_id, () => handle(body, member));
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : "server error" }, 500);
  }
}));

// ───────────── agent tasks (sent by the orchestrator) ─────────────
const TASKS: Record<string, TaskHandler> = {
  // AI Sales Representative: first emails and follow-ups (replies are answered the moment they arrive)
  outreach: async () => {
    // deno-lint-ignore no-explicit-any
    const r = (await run()) as any;
    if (r.off) return { waiting: "Emailing prospects is switched off. Turn on Autopilot in Bot knowledge → Autopilot when you want this agent to send emails." };
    if (r.error) return { waiting: String(r.error) };
    const parts = [
      r.emailed ? `emailed ${r.emailed} new ${r.emailed === 1 ? "prospect" : "prospects"}` : "",
      r.followups ? `sent ${r.followups} follow-up${r.followups === 1 ? "" : "s"}` : "",
      r.wasted ? `closed ${r.wasted} with no interest` : "",
    ].filter(Boolean);
    const problems = (r.errors ?? []).length;
    return {
      summary: parts.length || problems
        ? `${parts.length ? parts.join(", ").replace(/^./, (c: string) => c.toUpperCase()) : "No emails sent"}${problems ? `; ${problems} could not be sent: ${String(r.errors[0]).slice(0, 160)}` : ""}`
        : null,
      emailed: r.emailed, followups: r.followups, no_email: r.no_email, daily_left: r.daily_left, working_hours: r.working_hours, stopped: !!r.stopped,
    };
  },
  // Lead Qualification: hot / warm / cold and the next step for every open lead
  qualify_leads: async () => {
    const r = await scoreLeads(null);
    return { summary: r.scored ? `Checked ${r.scored} ${r.scored === 1 ? "lead" : "leads"}${r.ai ? " with AI" : " with the built-in rules"}` : null, scored: r.scored, ai: r.ai };
  },
};

// everything a signed-in team member can ask for, inside their organisation
// deno-lint-ignore no-explicit-any
async function handle(body: any, member: TeamUser): Promise<Response> {
  const user = member.email;
  {
    switch (body?.action) {
      case "run":
        return json(await run());
      case "add_reply": {
        const { data: conv } = await db.from("conversations").select("*").eq("id", body.conversation_id).maybeSingle();
        if (!conv || conv.channel !== "email") return json({ error: "This is not an email conversation." }, 400);
        const text = String(body.text ?? "").trim();
        if (!text) return json({ error: "Paste their reply first." }, 400);
        const problem = await configProblem(await getSettings());
        if (problem) return json({ error: problem }, 400);
        return json(await handleReply(conv, { text, subject: conv.email_subject ?? "", from: null }));
      }
      case "team_send": {
        const r = await teamSend(body, user);
        return json(r, "error" in r ? 400 : 200);
      }
      case "save_ai_key": {
        const key = String(body.key ?? "").trim();
        if (key) await db.from("app_secrets").upsert({ name: "ai_key", secret: key, updated_at: new Date(Date.now()).toISOString() });
        else await db.from("app_secrets").delete().eq("name", "ai_key");
        await db.from("bot_settings").update({ ai_has_key: !!key }).eq("id", 1);
        return json({ ok: true, has_key: !!key });
      }
      // tokens for Channels / Google Calendar, stored server-side only
      case "save_secret": {
        const ALLOWED = ["meta_app_secret", "meta_page_token", "wa_token", "google_sa", "google_places_key", "hunter_key", "serper_key", "apollo_key", "brevo_key"];
        const name = String(body.name ?? "");
        if (!ALLOWED.includes(name)) return json({ error: "unknown secret" }, 400);
        const value = String(body.value ?? "").trim();
        if (name === "google_sa" && value) {
          try {
            const j = JSON.parse(value);
            if (!j.client_email || !j.private_key) throw new Error();
          } catch { return json({ error: "That is not a Google service account key file (JSON with client_email and private_key)." }, 400); }
        }
        if (value.length > 20000) return json({ error: "too long" }, 400);
        if (value) await db.from("app_secrets").upsert({ name, secret: value, updated_at: new Date(Date.now()).toISOString() });
        else await db.from("app_secrets").delete().eq("name", name);
        const { data: cur } = await db.from("bot_settings").select("has_secret").eq("id", 1).maybeSingle();
        const has = { ...(cur?.has_secret ?? {}), [name]: !!value };
        if (name === "google_sa" && value) has.google_sa_email = JSON.parse(value).client_email;
        await db.from("bot_settings").update({ has_secret: has }).eq("id", 1);
        return json({ ok: true, has_secret: has });
      }
      case "test_calendar": {
        try { return json(await testGoogleCalendar(db, await getSettings())); } catch (e) { return json({ error: (e as Error).message }, 400); }
      }
      case "calendar_sync_call": {
        // a call was added, moved or cancelled on the Calls page
        const { data: c } = await db.from("calls").select("*").eq("id", body.call_id).maybeSingle();
        if (!c) return json({ error: "call not found" }, 404);
        const st = await getSettings();
        try {
          await removeFromGoogleCalendar(db, c, st);
          if (c.status === "scheduled" && c.scheduled_at) await addToGoogleCalendar(db, { ...c, google_event_id: null }, st);
          return json({ ok: true });
        } catch (e) { return json({ error: (e as Error).message }, 400); }
      }
      case "test_ai":
        return json(await testAI());
      case "score_leads":
        return json(await scoreLeads(Array.isArray(body.lead_ids) ? body.lead_ids : null));
      case "draft_proposal": {
        const r = await draftProposal(String(body.lead_id ?? ""));
        return json(r, "error" in r ? 400 : 200);
      }
      case "connect_tracking": {
        const r = await connectTracking();
        return json(r, "error" in r ? 400 : 200);
      }
      case "connect_replies": {
        const r = await connectReplies();
        return json(r, "error" in r ? 400 : 200);
      }
    }
    return json({ error: "unknown action" }, 400);
  }
}
