// PlinkMind Sales — Autopilot: the AI sales bot
//
// On a schedule it:
//   1. emails new opportunities that match ≥ "Autopilot min match %" and have a published business email
//   2. sends up to 3 follow-ups (days 3, 7, 14) if there is no reply, then moves silent ones to Waste
//   3. checks back with clients who said "not now", and reminds the team of unanswered bot questions
// Emails go out from the owner's Gmail (Gmail API) or through Brevo. Every 3 minutes it reads new
// Gmail replies (action check_replies). For each reply it:
//   reads it → answers (AI model or simple rules) → offers call times → books the call
//   → every real reply = a lead with the conversation; "not now" = check back later;
//     a question the bot can't answer = holding reply + the bot asks the team privately (owner_questions);
//     no = Waste (+ never emailed again)
//
// Deploy: supabase functions deploy autopilot --no-verify-jwt   (files: index.ts, brain.ts, gmail.ts, emailTemplate.ts, ai.ts, extras.ts …)
// Secrets: BREVO_API_KEY (or each client's own key, email.ts), CRON_SECRET, SITE_URL (same as the other functions)
//
// Actions (POST JSON):
//   { action: "run" }                                    → cron or logged-in user
//   ?action=inbound&key=<key derived from CRON_SECRET>  (Brevo webhook body)  → Brevo inbound parsing
//   { action: "add_reply", conversation_id, text }       → logged-in user pasted the client's reply
//   { action: "team_send", conversation_id, text }       → logged-in user replies by email from the Inbox
//   { action: "save_ai_key", key }  { action: "test_ai" }  { action: "connect_replies" }  → logged-in user
//   { action: "check_replies" }                          → cron (every 3 min) or logged-in user: read new Gmail replies
//   { action: "owner_answer", question_id, answer }      → the team answers the bot's question; the bot replies to the client
//   { action: "manual_send", opportunity_id, to, subject, body } → "Write email" on Opportunities, the bot handles the replies
//   { action: "gmail_save_client" | "gmail_auth_url" | "gmail_disconnect" | "gmail_status" | "gmail_test" } → admin
//   GET ?action=gmail_callback&code&state                → Google sends the owner back here after "Connect Gmail"
// deno-lint-ignore-file no-explicit-any

import { createClient } from "npm:@supabase/supabase-js@2";
import { ADMIN_ONLY, isCronRequest, type TeamUser, teamUser, validWebhookKey, webhookKey, withCors } from "./security.ts";
import { currentOrgId, orgScratch, runAsOrg, runForOrgs, tenantClient } from "./tenant.ts";
import { emailKey } from "./email.ts";
import { brevoInput, brevoProblem } from "./brevoSetup.ts";
import { runAgentTask, stopRequested, type TaskHandler } from "./tasks.ts";
import { deadline } from "./deadline.ts";
import { aiChat, loadAIConfig, parseJsonLoose, type AIConfig } from "./ai.ts";
import {
  addToGoogleCalendar, aiProposal, aiTemperature, b64, makeIcs, meetingLink, removeFromGoogleCalendar, ruleTemperature, templateProposal, testGoogleCalendar, type ProposalDraft, type Temp,
} from "./extras.ts";
import {
  cleanPersonal, type Ctx, decide, type Decision, firstEmail, followupEmail, holdingReply, isTender, newPartOfReply, ownerAnswerPrompt, personalPrompt, worthEmailing, contactProblem,
  replyPrompt, ruleReply, safeAiReply, type Slot, slotList,
} from "./brain.ts";
import { authUrl, exchangeCode, type Gmail, GmailAuthError, gmailClient, headerOf, messageText, plainAddress } from "./gmail.ts";
import { type Cta, renderEmail, toParagraphs } from "./emailTemplate.ts";
import { callScriptPrompt, cleanCallScript, firstName, reengageEmail, topicOf, waNumber, waTemplate } from "./reach.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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
  const s = data ?? {};
  if (!(s.inbound_connected && s.reply_domain) && !viaGmail(s)) s.shared_reply_domain = await sharedReplyDomain();
  return s;
}

// The owner's Brevo reply domain, for a company that may use it (037). Every reply address carries its
// conversation's own code, so inbound() finds the right company.
async function sharedReplyDomain(): Promise<string | null> {
  const box = orgScratch<{ v?: string | null }>("shared-reply-domain", () => ({}));
  if (box.v === undefined) {
    box.v = null;
    const org = currentOrgId();
    const { data: setup } = org ? await plain.rpc("org_setup", { p_org: org }) : { data: null };
    if (setup?.replies === "shared") {
      const { data: boss } = await plain.from("organizations").select("id").eq("is_default", true).maybeSingle();
      const { data: b } = await plain.from("bot_settings").select("reply_domain").eq("org_id", boss?.id).maybeSingle();
      box.v = String(b?.reply_domain ?? "").trim().toLowerCase() || null;
    }
  }
  return box.v;
}

async function loadKnowledge() {
  const [o, f] = await Promise.all([
    db.from("offerings").select("*").eq("active", true).order("created_at"),
    db.from("faqs").select("question, answer").order("created_at", { ascending: false }).limit(60), // newest first: what the bot learned lately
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
  s.inbound_connected && s.reply_domain ? `r-${token}@${String(s.reply_domain).trim().toLowerCase()}`
    : s.shared_reply_domain ? `r-${token}@${s.shared_reply_domain}`
    : String(s.sender_email);

// short and clean in the email: /c/<token> opens the chat with "Book a call" (src/App.jsx)
const bookingLink = (token: string) => `${SITE_URL}/c/${token}`;

const viaGmail = (s: any) => s?.email_via === "gmail";

async function configProblem(s: any): Promise<string | null> {
  if (!SITE_URL) return "Add the SITE_URL secret in Supabase (your Vercel address), so emails can link to the chatbot.";
  if (viaGmail(s)) {
    const { data } = await db.from("app_secrets").select("name").eq("name", "gmail_refresh_token").maybeSingle();
    if (!data) return "Gmail is not connected: Settings → Bot knowledge → Email → Connect Gmail.";
    if (s.gmail_error) return `Gmail needs to be connected again (${s.gmail_error}). Settings → Bot knowledge → Email → Connect Gmail.`;
    return null;
  }
  if (!(await emailKey(db))) return "Email is not set up: add a Brevo API key (Settings → Bot knowledge → Email) or the BREVO_API_KEY secret in Supabase.";
  if (!EMAIL_RE.test(String(s.sender_email ?? ""))) return "Set a sender email (verified in Brevo) in Bot knowledge.";
  if (!SITE_URL) return "Add the SITE_URL secret in Supabase (your Vercel address), so emails can link to the chatbot.";
  return null;
}

type Attachment = { name: string; content: string }; // content = base64

async function brevoSend(s: any, o: { to: string; subject: string; text: string; html?: string; replyTo: string; inReplyTo?: string | null; attachments?: Attachment[] }) {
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
    ...(o.html ? { htmlContent: o.html } : {}),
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

// ───────────── Gmail ─────────────
let gmailCache: { org: string; gm: Gmail; at: number } | null = null;
async function gmailFor(s: any): Promise<Gmail> {
  const org = String(s.org_id ?? "");
  if (gmailCache && gmailCache.org === org && Date.now() - gmailCache.at < 10 * 60000) return gmailCache.gm;
  const gm = await gmailClient(db, String(s.gmail_address ?? "").toLowerCase());
  if (!gm) throw new Error("Gmail is not connected: Settings → Bot knowledge → Email → Connect Gmail.");
  if (!gm.address) await gm.profile();
  gmailCache = { org, gm, at: Date.now() };
  return gm;
}

// the refresh token stopped working: stop sending, tell the team once
async function gmailBroken(s: any, message: string) {
  gmailCache = null;
  await db.from("bot_settings").update({ gmail_error: message.slice(0, 300) }).eq("id", 1);
  if (!s.gmail_error) {
    await db.from("alerts").insert({ kind: "info", title: "Reconnect Gmail: the bot can't send or read emails", body: message, link: "/settings/knowledge" });
  }
  s.gmail_error = message;
}

type Outgoing = { subject: string; paragraphs: string[]; cta?: Cta | null; optOut?: boolean; attachments?: Attachment[]; inReplyTo?: string | null };

// Every email to a client goes through here: one template, Gmail (same thread) or Brevo.
async function sendToClient(s: any, conv: any, o: Outgoing): Promise<{ id: string; testMode: boolean; text: string; via: "gmail" | "brevo" }> {
  const testTo = String(s.autopilot_test_email ?? "").trim().toLowerCase();
  const testMode = EMAIL_RE.test(testTo);
  // Gmail has no open tracking of its own: a tiny image tells us when the client opens it (never in test mode)
  const pixelUrl = viaGmail(s) && !testMode && /^[a-f0-9]{16}$/.test(String(conv.email_token ?? "")) ? openPixelUrl(conv.email_token) : null;
  const { html, text } = renderEmail({ paragraphs: o.paragraphs, settings: s, cta: o.cta ?? null, optOut: o.optOut, pixelUrl });
  const to = String(conv.contact_email);
  if (!viaGmail(s)) {
    const sent = await brevoSend(s, { to, subject: o.subject, text, html, replyTo: replyAddress(s, conv.email_token), inReplyTo: o.inReplyTo ?? conv.last_email_id, attachments: o.attachments });
    return { ...sent, text, via: "brevo" };
  }
  try {
    const gm = await gmailFor(s);
    const sent = await gm.send({
      to: testMode ? testTo : to,
      subject: testMode ? `[TEST → ${to}] ${o.subject}` : o.subject,
      html, text,
      fromName: String(s.signer_name || s.sender_name || s.company_name || ""),
      threadId: conv.gmail_thread_id ?? null,
      inReplyTo: o.inReplyTo ?? conv.last_email_id ?? null,
      attachments: o.attachments,
    });
    const patch = { gmail_thread_id: sent.threadId, last_gmail_msg_id: sent.id, last_email_id: sent.messageIdHeader ?? conv.last_email_id ?? null };
    await db.from("conversations").update(patch).eq("id", conv.id);
    Object.assign(conv, patch);
    return { id: sent.id, testMode, text, via: "gmail" };
  } catch (e) {
    if (e instanceof GmailAuthError) await gmailBroken(s, e.message);
    throw e;
  }
}

// one line in the lead's timeline (lead_events); before there is a lead it hangs on the conversation
async function logEvent(conv: any, kind: string, text: string, meta: any = null) {
  await db.from("lead_events").insert({
    lead_id: conv?.lead_id ?? null, conversation_id: conv?.id ?? null, opportunity_id: conv?.opportunity_id ?? null,
    kind, text: String(text ?? "").slice(0, 600), meta,
  });
}

async function emailTeam(s: any, subject: string, text: string, attachments?: Attachment[]) {
  const to = String(s.alert_emails ?? "").split(/[,;\s]+/).map((e) => e.trim()).filter((e) => EMAIL_RE.test(e));
  if (!to.length) return;
  if (!(await emailKey(db)) || !EMAIL_RE.test(String(s.sender_email ?? ""))) {
    // no Brevo: alerts come from the connected Gmail instead
    if (!viaGmail(s) || s.gmail_error) return;
    try {
      const gm = await gmailFor(s);
      for (const addr of to.slice(0, 5)) {
        await gm.send({ to: addr, subject: subject.slice(0, 200), text, html: `<pre style="font-family:Arial,sans-serif;white-space:pre-wrap">${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>`, fromName: "PlinkMind Sales bot", attachments });
      }
      await db.from("email_log").insert({ to_email: to.join(","), subject: subject.slice(0, 200), kind: "alert", provider_id: null });
    } catch (e) {
      console.error("team email (gmail) failed", e);
    }
    return;
  }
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

function ctxFor(s: any, k: any, opp: any, slots: Slot[], history: any[], phoneKnown: boolean, token: string, ownerFacts: string[] = []): Ctx {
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
    ownerFacts,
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
  let aiDown = false;
  for (const opp of opps ?? []) {
    const email = String(opp.contact_email ?? "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      await noEmailOpportunity(s, k, opp, out, ai);
      continue;
    }
    // a genuine contact only: no no-reply, HR/careers/billing inboxes or the portal's own helpdesk
    const badContact = contactProblem(email, opp);
    if (badContact) {
      await noEmailOpportunity(s, k, opp, out, ai, badContact);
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

    // the shared AI is out for now (daily allowance, or no answer): wait for its buyer check instead of
    // emailing somebody nobody checked
    if (aiDown && opp.ai_fit !== "yes") continue;

    // claim it, so two runs never email the same opportunity
    const { data: claimed } = await db.from("opportunities").update({ bot_stage: "sending" }).eq("id", opp.id).is("bot_stage", null).select("id");
    if (!claimed?.length) continue;

    const token = token16();
    const ctx = ctxFor(s, k, opp, [], [], !!opp.contact_phone, token);
    // the AI writes two personal lines (about them, and why we fit); anything unsafe is dropped
    // the AI acts as sales manager first: is this a real buyer for us? (no AI → the match % decides alone)
    let personal: ReturnType<typeof cleanPersonal> | null = null;
    if (ai) {
      try {
        personal = cleanPersonal(parseJsonLoose(await aiChat(ai, personalPrompt(ctx), { json: true, maxTokens: 320, timeoutMs: 30000 })));
      } catch (e) {
        out.ai_error = (e as Error).message;
        if (ai.shared) {
          aiDown = true;
          if (opp.ai_fit !== "yes") {
            await db.from("opportunities").update({ bot_stage: null }).eq("id", opp.id);
            continue;
          }
        }
      }
    }
    // already judged: "no" by the finder's AI → no email; "yes" (by the finder's AI, or approved by you) → email
    const minFit = Number(s.autopilot_min_fit ?? 40);
    const verdict = minFit <= 0 ? { ok: true, why: "" } : opp.ai_fit === "no"
      ? { ok: false, why: `Not a likely buyer${opp.ai_reason ? `: ${opp.ai_reason}` : ""}` }
      : opp.ai_fit === "yes" ? { ok: true, why: "" } : worthEmailing(personal, minFit);
    if (!verdict.ok) {
      // not emailed; moved to Waste with the reason, so the team can see why and restore it if the AI was wrong
      await db.from("opportunities").update({ status: "waste", bot_stage: "not_buyer", waste_reason: verdict.why.slice(0, 300) }).eq("id", opp.id);
      out.not_buyer = (out.not_buyer ?? 0) + 1;
      continue;
    }
    const mail = firstEmail(ctx, personal);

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
      const sent = await sendToClient(s, conv, { subject: mail.subject, paragraphs: mail.paragraphs, cta: mail.cta, optOut: true });
      await addMessage(conv.id, "bot", sent.text, { email: true, subject: mail.subject, via: sent.via, test: sent.testMode || undefined });
      await db.from("conversations").update({ ...(sent.via === "brevo" ? { last_email_id: sent.id || null } : {}), unread: false }).eq("id", conv.id);
      await logEmail({ to_email: email, subject: mail.subject, kind: "autopilot", step: "first", opportunity_id: opp.id, sent_by: "autopilot", provider_id: sent.id });
      await logEvent(conv, "emailed", `First email sent: “${mail.subject}”`);
      const now = new Date(Date.now()).toISOString();
      await db.from("opportunities").update({ status: "contacted", bot_stage: "emailed", conversation_id: conv.id, sent_at: now, bot_last_at: now, followups: 0 }).eq("id", opp.id);
      // a tender is worth a bid whether or not they reply: it goes to Leads now, with the bid deadline
      if (isTender(opp)) await tenderLead(s, k, opp, conv, out);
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
// Follow-up 1 after `followup_days` (default 3), then 4 and 7 days later (days 3, 7, 14).
// 7 days after the last follow-up with no reply the opportunity goes to Waste.
function followupGapDays(done: number, first: number, max: number): number {
  if (done >= max) return 7;
  return [first, 4, 7][Math.min(done, 2)] ?? 7;
}

async function followUps(s: any, k: any, budget: { left: number }, out: any) {
  const first = Math.max(1, Number(s.followup_days ?? 3));
  const max = Math.max(0, Math.min(3, Number(s.max_followups ?? 3)));
  const { data: opps } = await db.from("opportunities").select("*").eq("bot_stage", "emailed")
    .lt("bot_last_at", new Date(Date.now() - Math.min(first, 4) * 86400000).toISOString()).order("bot_last_at").limit(80);

  const dl = deadline();
  for (const opp of opps ?? []) {
    const done = opp.followups ?? 0;
    if (Date.now() - new Date(opp.bot_last_at).getTime() < followupGapDays(done, first, max) * 86400000) continue;
    if (!dl.enough(40000)) { out.time_limit = true; break; }
    if (await stopRequested()) { out.stopped = true; break; } // an admin pressed Pause / Stop
    const { data: conv } = await db.from("conversations").select("*").eq("id", opp.conversation_id).maybeSingle();
    if (!conv) {
      await db.from("opportunities").update({ bot_stage: "human" }).eq("id", opp.id);
      continue;
    }
    if (done >= max) {
      await db.from("opportunities").update({
        status: "waste", bot_stage: "waste", waste_reason: `No reply after ${done + 1} email${done ? "s" : ""}`,
      }).eq("id", opp.id);
      await db.from("conversations").update({ status: "closed", outcome: "waste" }).eq("id", conv.id);
      await logEvent(conv, "lost", `No reply after ${done + 1} emails: closed`);
      out.wasted++;
      continue;
    }
    if (!workingHours() || budget.left <= 0) continue;

    const { data: claimed } = await db.from("opportunities").update({ followups: done + 1, bot_last_at: new Date(Date.now()).toISOString() })
      .eq("id", opp.id).eq("followups", done).eq("bot_stage", "emailed").select("id");
    if (!claimed?.length) continue;

    const ctx = ctxFor(s, k, opp, [], [], !!opp.contact_phone, conv.email_token);
    const mail = followupEmail(ctx, done + 1);
    const subject = reSubject(conv.email_subject ?? opp.title);
    try {
      const sent = await sendToClient(s, conv, { subject, paragraphs: mail.paragraphs, cta: mail.cta, optOut: done + 1 >= max });
      await addMessage(conv.id, "bot", sent.text, { email: true, subject, followup: done + 1, via: sent.via });
      await db.from("conversations").update({ unread: false }).eq("id", conv.id);
      await logEmail({ to_email: conv.contact_email, subject, kind: "autopilot", step: "followup", opportunity_id: opp.id, sent_by: "autopilot", provider_id: sent.id });
      await logEvent(conv, "followup", `Follow-up ${done + 1} of ${max} sent`);
      out.followups++;
      budget.left--;
    } catch (e) {
      await db.from("opportunities").update({ followups: done }).eq("id", opp.id);
      out.errors.push((e as Error).message);
      break;
    }
  }
}

// ───────────── 3. "not now" → check back on the agreed date ─────────────
async function laterCheckIns(s: any, k: any, budget: { left: number }, out: any) {
  if (!workingHours()) return;
  const { data: convs } = await db.from("conversations").select("*").eq("channel", "email").eq("status", "bot")
    .lt("bot_state->>later_until", new Date(Date.now()).toISOString()).limit(20);
  for (const conv of convs ?? []) {
    if (budget.left <= 0) break;
    const { data: opp } = conv.opportunity_id ? await db.from("opportunities").select("*").eq("id", conv.opportunity_id).maybeSingle() : { data: null };
    const { data: blocked } = await db.from("do_not_contact").select("email").eq("email", conv.contact_email).maybeSingle();
    const state = { ...(conv.bot_state ?? {}) };
    delete state.later_until;
    await db.from("conversations").update({ bot_state: state }).eq("id", conv.id); // claim: only once
    if (blocked) continue;
    const ctx = ctxFor(s, k, opp, [], [], !!opp?.contact_phone, conv.email_token);
    const about = opp?.kind === "prospect" ? `${ctx.offering?.name ?? "our solutions"}` : `“${String(opp?.title ?? "your requirement").slice(0, 90)}”`;
    const subject = reSubject(conv.email_subject ?? "Your requirement");
    try {
      const sent = await sendToClient(s, conv, {
        subject,
        paragraphs: ["Hello,", `As promised, I'm checking back about ${about}. Is now a better time for a short 15-minute call?`],
        cta: { label: `Chat with ${String(s.bot_signature ?? "").trim() || `${s.company_name || "our"} Assistant`}`, url: bookingLink(conv.email_token) },
        optOut: true,
      });
      await addMessage(conv.id, "bot", sent.text, { email: true, subject, check_back: true, via: sent.via });
      await logEmail({ to_email: conv.contact_email, subject, kind: "autopilot", step: "followup", opportunity_id: opp?.id ?? null, sent_by: "autopilot", provider_id: sent.id });
      await logEvent(conv, "followup", "Checked back as agreed");
      if (opp) await db.from("opportunities").update({ bot_stage: "emailed", followups: Math.max(0, Number(s.max_followups ?? 3) - 1), bot_last_at: new Date(Date.now()).toISOString() }).eq("id", opp.id);
      budget.left--;
      out.check_backs = (out.check_backs ?? 0) + 1;
    } catch (e) {
      out.errors.push((e as Error).message);
      break;
    }
  }
}

// ───────────── 4. questions the team hasn't answered ─────────────
// After 24 hours: one polite "still checking" email to the client and a second reminder to the team.
async function ownerReminders(s: any, out: any) {
  const { data: qs } = await db.from("owner_questions").select("*").eq("status", "open").is("reminded_at", null)
    .lt("created_at", new Date(Date.now() - 86400000).toISOString()).limit(10);
  for (const q of qs ?? []) {
    const { data: conv } = await db.from("conversations").select("*").eq("id", q.conversation_id).maybeSingle();
    await db.from("owner_questions").update({ reminded_at: new Date(Date.now()).toISOString() }).eq("id", q.id);
    if (!conv) continue;
    if (conv.status === "bot" && workingHours()) {
      try {
        const subject = reSubject(conv.email_subject ?? "Your question");
        const sent = await sendToClient(s, conv, { subject, paragraphs: ["Hello,", "Just a quick note: I'm still confirming the details of your question with our team and will get back to you shortly. Thank you for your patience."] });
        await addMessage(conv.id, "bot", sent.text, { email: true, subject, via: sent.via });
      } catch (e) {
        out.errors.push((e as Error).message);
      }
    }
    await alert(s, "info", `Still waiting for your answer: ${conv.contact_email}`, `The bot asked: ${q.question}\n\nAnswer it in Conversations so the bot can reply.`, `/conversations?c=${conv.id}`, true);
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
  await laterCheckIns(s, k, budget, out);
  await ownerReminders(s, out);
  if (out.working_hours) await contactNew(s, k, ai, budget, out);
  else {
    // outside working hours: the ones without an email still become calls / bids or are marked, so the team sees them
    const { data } = await db.from("opportunities").select("*")
      .eq("status", "new").is("bot_stage", null).is("contact_email", null).gte("match_score", Number(s.autopilot_min_score ?? 50)).limit(40);
    for (const opp of data ?? []) await noEmailOpportunity(s, k, opp, out, ai);
  }
  await reengage(s, k, budget, out);
  await waOutreach(s, k, out);
  if (out.to_call) {
    await alert(s, "info", `📞 ${out.to_call} new lead${out.to_call === 1 ? "" : "s"} to call`,
      "These opportunities have a phone number but no email, so the bot can't write to them. They are in Leads with the next step \"Call\".", "/leads", true);
  }
  out.daily_left = budget.left;

  if (out.emailed || out.followups) {
    const test = EMAIL_RE.test(String(s.autopilot_test_email ?? "")) ? " (test mode: sent to your test address)" : "";
    await alert(s, "info", `Bot emailed ${out.emailed} new ${out.emailed === 1 ? "opportunity" : "opportunities"}${out.followups ? ` and sent ${out.followups} follow-up${out.followups > 1 ? "s" : ""}` : ""}${test}`,
      "The bot will reply when they answer. See Opportunities → Bot talking.", "/opportunities");
  }
  if (out.whatsapp) {
    await alert(s, "info", `💬 Bot sent ${out.whatsapp} WhatsApp message${out.whatsapp === 1 ? "" : "s"}`, "Their replies come to Inbox, where the WhatsApp bot answers them.", "/inbox");
  }
  if (out.wa_error) out.errors.push(out.wa_error);
  if (out.errors.length) {
    await alert(s, "info", "Autopilot could not send some emails", out.errors.slice(0, 3).join("\n"), "/settings/knowledge");
  }
  return out;
}

// ───────────── leads & calls ─────────────
// ───────────── leads that don't wait for a reply ─────────────
const DAY = 86400000;

// a lead straight from an opportunity (no email conversation): phone-only, or a tender without an email
async function leadFromOpportunity(k: any, opp: any, nextStep: string, nextAt: string, stage = "new") {
  if (opp.lead_id) {
    await db.from("leads").update({ next_step: nextStep, next_step_at: nextAt, next_step_alerted: false }).eq("id", opp.lead_id);
    return opp.lead_id as string;
  }
  const off = k.offerings.find((o: any) => o.id === opp.offering_id);
  const { data, error } = await db.from("leads").insert({
    name: opp.contact_name ?? null, organization: opp.org_name ?? null, phone: opp.contact_phone ?? null, email: opp.contact_email ?? null,
    stage, score: Math.min(100, Math.max(50, Number(opp.match_score ?? 50))), offering_id: opp.offering_id ?? null, interest: off?.name ?? null,
    requirement: opp.title ?? null, source: "finder", next_step: nextStep, next_step_at: nextAt, next_step_alerted: false,
    notes: [`Opportunity: ${opp.title ?? ""}`, opp.url].filter(Boolean).join("\n"),
  }).select("id").single();
  if (error) throw error;
  await db.from("opportunities").update({ lead_id: data.id }).eq("id", opp.id);
  return data.id as string;
}

// the bid deadline as a next step (2 days before it, so there is time to prepare)
function bidStep(opp: any): { text: string; at: string } {
  const due = opp.deadline ? new Date(opp.deadline).getTime() : NaN;
  if (Number.isFinite(due) && due > Date.now()) {
    return { text: `Submit bid by ${fmtIST(due)}`, at: new Date(Math.max(Date.now(), due - 2 * DAY)).toISOString() };
  }
  return { text: "Check the tender documents and submit a bid", at: new Date(Date.now() + DAY).toISOString() };
}

async function tenderLead(s: any, k: any, opp: any, conv: any | null, out: any) {
  try {
    const step = bidStep(opp);
    const leadId = await leadFromOpportunity(k, opp, step.text, step.at, "qualified");
    if (conv) {
      await db.from("conversations").update({ lead_id: leadId }).eq("id", conv.id);
      conv.lead_id = leadId;
      await db.from("lead_events").update({ lead_id: leadId }).eq("conversation_id", conv.id).is("lead_id", null);
    }
    await db.from("lead_events").insert({ lead_id: leadId, opportunity_id: opp.id, conversation_id: conv?.id ?? null, kind: "lead", text: `Tender: ${step.text}` });
    await alert(s, "info", `📄 Tender to bid on: ${String(opp.title ?? "").slice(0, 80)}`,
      `${step.text}.${conv ? " The bot also wrote to them for the tender documents." : " There is no email to write to."}\n${opp.url ?? ""}`, "/leads", true);
    out.tenders = (out.tenders ?? 0) + 1;
  } catch (e) {
    out.errors.push(`Tender lead: ${(e as Error).message}`);
  }
}

// no email: a phone number → a lead to call; a tender → a lead to bid; otherwise wait for an email to be found
async function noEmailOpportunity(s: any, k: any, opp: any, out: any, ai: AIConfig | null = null, badContact = "") {
  const phone = String(opp.contact_phone ?? "").trim();
  if (isTender(opp)) {
    await db.from("opportunities").update({ bot_stage: "bid" }).eq("id", opp.id).is("bot_stage", null);
    await tenderLead(s, k, opp, null, out);
    return;
  }
  if (phone) {
    const { data: claimed } = await db.from("opportunities").update({ bot_stage: "call" }).eq("id", opp.id).is("bot_stage", null).select("id");
    if (!claimed?.length) return;
    try {
      const leadId = await leadFromOpportunity(k, opp, `Call ${phone}`, new Date(Date.now()).toISOString());
      await db.from("lead_events").insert({ lead_id: leadId, opportunity_id: opp.id, kind: "lead", text: `No email, only a phone number: call ${phone}` });
      await addCallScript(s, k, opp, leadId, ai);
      out.to_call = (out.to_call ?? 0) + 1;
    } catch (e) {
      await db.from("opportunities").update({ bot_stage: null }).eq("id", opp.id);
      out.errors.push(`Call lead: ${(e as Error).message}`);
    }
    return;
  }
  if (badContact) {
    // keep it (it may be a real buyer), but never email that address: the team finds the right person
    await db.from("opportunities").update({ bot_stage: "bad_contact", waste_reason: badContact.slice(0, 300) }).eq("id", opp.id).is("bot_stage", null);
    out.bad_contact = (out.bad_contact ?? 0) + 1;
    return;
  }
  await db.from("opportunities").update({ bot_stage: "no_email" }).eq("id", opp.id).is("bot_stage", null);
  out.no_email++;
}

// ───────────── call script (for the team, never sent) ─────────────
async function addCallScript(s: any, k: any, opp: any, leadId: string, ai: AIConfig | null) {
  if (!ai) return;
  try {
    const ctx = ctxFor(s, k, opp, [], [], true, "");
    const script = cleanCallScript(await aiChat(ai, callScriptPrompt(ctx), { maxTokens: 320, timeoutMs: 25000 }));
    if (script) await db.from("lead_events").insert({ lead_id: leadId, opportunity_id: opp.id, kind: "call_script", text: script.slice(0, 1500) });
  } catch (e) {
    console.error("call script", e);
  }
}

// ───────────── WhatsApp outreach (an approved template; the WhatsApp bot answers their reply) ─────────────
async function waSentToday(): Promise<number> {
  const { count } = await db.from("email_log").select("id", { count: "exact", head: true }).eq("kind", "whatsapp").gte("created_at", istMidnightIso());
  return count ?? 0;
}

function waError(j: any, status: number, template: string): string {
  const e = j?.error ?? {};
  if (e.code === 190) return "WhatsApp refused the access token (expired or wrong). Paste a new one in Bot knowledge → Channels.";
  if (e.code === 132001 || e.code === 132000) return `WhatsApp does not know the template “${template}”, or its body does not use exactly {{1}} and {{2}}.`;
  if (e.code === 131026) return "This number is not on WhatsApp.";
  return `WhatsApp: ${String(e.message ?? status)}`;
}

// reason: "phone_only" (no email) or "no_reply" (the emails got no answer)
async function waReach(s: any, k: any, opp: any, reason: "phone_only" | "no_reply", out: any): Promise<boolean> {
  const template = String(s.wa_outreach_template ?? "").trim();
  if (!s.wa_outreach_on || !template || opp.wa_sent_at) return false;
  const to = waNumber(opp.contact_phone);
  if (!to) return false;
  const phoneId = String(s.wa_phone_number_id ?? "").trim();
  const token = await readSecret("wa_token");
  if (!token || !phoneId) {
    out.wa_error = "WhatsApp outreach is on, but WhatsApp is not connected (Bot knowledge → Channels).";
    return false;
  }
  // already talking to this number on WhatsApp → leave it to that chat
  const { data: chat } = await db.from("conversations").select("id").eq("visitor_id", `wa-${to}`).limit(1).maybeSingle();
  if (chat) {
    await db.from("opportunities").update({ wa_sent_at: new Date().toISOString() }).eq("id", opp.id).is("wa_sent_at", null);
    return false;
  }
  const { data: claimed } = await db.from("opportunities").update({ wa_sent_at: new Date().toISOString() }).eq("id", opp.id).is("wa_sent_at", null).select("id");
  if (!claimed?.length) return false;

  const ctx = ctxFor(s, k, opp, [], [], true, "");
  const name = firstName(opp.contact_name);
  const topic = topicOf(ctx);
  const res = await fetch(`https://graph.facebook.com/${String(s.meta_api_version || "v25.0")}/${phoneId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, ...waTemplate(template, String(s.wa_outreach_lang || "en"), [name, topic]) }),
    signal: AbortSignal.timeout(20000),
  }).catch((e) => ({ ok: false, status: 0, json: async () => ({ error: { message: String(e?.message ?? e) } }) } as any));
  if (!res.ok) {
    const msg = waError(await res.json().catch(() => ({})), res.status, template);
    // a number that isn't on WhatsApp stays marked as tried; anything else is tried again later
    if (!/not on WhatsApp/.test(msg)) await db.from("opportunities").update({ wa_sent_at: null }).eq("id", opp.id);
    out.wa_error = msg;
    return false;
  }

  const { data: conv } = await db.from("conversations").insert({
    visitor_id: `wa-${to}`, channel: "whatsapp", external_id: to, display_name: opp.contact_name ?? opp.org_name ?? null, page_url: "whatsapp",
    status: "bot", opportunity_id: opp.id, lead_id: opp.lead_id ?? null, unread: false, bot_state: { wa_outreach: reason },
  }).select().single();
  if (conv) {
    await addMessage(conv.id, "bot", `WhatsApp message sent (template “${template}”: name ${name}, about ${topic}).`, { whatsapp_template: template });
    await logEvent(conv, "whatsapp", `WhatsApp message sent to +${to}${reason === "no_reply" ? " (no reply to the emails)" : ""}`);
  }
  await logEmail({ to_email: `+${to}`, subject: `WhatsApp: ${topic}`, kind: "whatsapp", step: reason, opportunity_id: opp.id, sent_by: "autopilot" });
  if (opp.lead_id && reason === "phone_only") {
    const at = new Date(Date.now() + 2 * DAY).toISOString();
    await db.from("leads").update({ next_step: `WhatsApp sent. Call ${opp.contact_phone} if no reply`, next_step_at: at, next_step_alerted: false }).eq("id", opp.lead_id);
  }
  out.whatsapp = (out.whatsapp ?? 0) + 1;
  return true;
}

// phone-only leads and email contacts who never replied (last 60 days) get one WhatsApp message
async function waOutreach(s: any, k: any, out: any) {
  if (!s.wa_outreach_on || !String(s.wa_outreach_template ?? "").trim() || !workingHours()) return;
  let left = Math.max(0, Number(s.wa_daily_limit ?? 20) - (await waSentToday()));
  if (left <= 0) return;
  const since = new Date(Date.now() - 60 * DAY).toISOString();
  const { data: calls } = await db.from("opportunities").select("*").eq("bot_stage", "call").is("wa_sent_at", null).not("contact_phone", "is", null)
    .gte("created_at", since).order("match_score", { ascending: false }).limit(20);
  const { data: silent } = await db.from("opportunities").select("*").eq("bot_stage", "waste").like("waste_reason", "No reply after%")
    .is("wa_sent_at", null).not("contact_phone", "is", null).gte("bot_last_at", since).order("bot_last_at", { ascending: false }).limit(20);
  const dl = deadline();
  for (const [opp, reason] of [...(calls ?? []).map((o: any) => [o, "phone_only"] as const), ...(silent ?? []).map((o: any) => [o, "no_reply"] as const)]) {
    if (left <= 0 || !dl.enough(30000) || out.wa_error) break;
    if (await stopRequested()) { out.stopped = true; break; }
    if (await waReach(s, k, opp, reason, out)) left--;
  }
}

// ───────────── a fresh email to old non-replies (once) ─────────────
async function reengage(s: any, k: any, budget: { left: number }, out: any) {
  const days = Number(s.reengage_days ?? 45);
  if (!(days > 0) || !workingHours() || budget.left <= 0) return;
  const { data: opps } = await db.from("opportunities").select("*").eq("bot_stage", "waste").like("waste_reason", "No reply after%")
    .is("reengaged_at", null).not("conversation_id", "is", null).lt("bot_last_at", new Date(Date.now() - days * DAY).toISOString())
    .order("match_score", { ascending: false }).limit(10);
  const dl = deadline();
  let perRun = Math.min(3, budget.left);
  for (const opp of opps ?? []) {
    if (perRun <= 0 || !dl.enough(40000)) break;
    if (await stopRequested()) { out.stopped = true; break; }
    const { data: conv } = await db.from("conversations").select("*").eq("id", opp.conversation_id).maybeSingle();
    const email = String(conv?.contact_email ?? "").toLowerCase();
    const { data: blocked } = email ? await db.from("do_not_contact").select("email").eq("email", email).maybeSingle() : { data: null };
    const { data: claimed } = await db.from("opportunities").update({ reengaged_at: new Date().toISOString() }).eq("id", opp.id).is("reengaged_at", null).select("id");
    if (!claimed?.length || !conv || !EMAIL_RE.test(email) || blocked || conv.outcome === "lead") continue;

    const ctx = ctxFor(s, k, opp, [], [], !!opp.contact_phone, conv.email_token);
    const mail = reengageEmail(ctx);
    const subject = reSubject(conv.email_subject ?? opp.title);
    try {
      await db.from("conversations").update({ status: "bot", outcome: null }).eq("id", conv.id);
      const sent = await sendToClient(s, conv, { subject, paragraphs: mail.paragraphs, cta: mail.cta, optOut: true });
      await addMessage(conv.id, "bot", sent.text, { email: true, subject, reengage: true, via: sent.via });
      await logEmail({ to_email: email, subject, kind: "autopilot", step: "reengage", opportunity_id: opp.id, sent_by: "autopilot", provider_id: sent.id });
      // back in the follow-up flow with no follow-ups left: closed again after 7 days if there is still no reply
      await db.from("opportunities").update({ status: "contacted", bot_stage: "emailed", bot_last_at: new Date().toISOString(), waste_reason: null }).eq("id", opp.id);
      await logEvent(conv, "followup", `Wrote again after ${days} days with a fresh note`);
      out.reengaged = (out.reengaged ?? 0) + 1;
      budget.left--;
      perRun--;
    } catch (e) {
      await db.from("conversations").update({ status: "closed", outcome: "waste" }).eq("id", conv.id);
      out.errors.push((e as Error).message);
      break;
    }
  }
}

// ───────────── the client opened the email (Gmail tracking image) ─────────────
const PIXEL = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"), (c) => c.charCodeAt(0));

async function emailOpened(token: string) {
  if (!/^[a-f0-9]{16}$/.test(token)) return;
  const { data: c } = await plain.from("conversations").select("id, org_id").eq("email_token", token).maybeSingle();
  if (!c?.org_id) return;
  await runAsOrg(c.org_id, async () => {
    const { data: conv } = await db.from("conversations").select("*").eq("id", c.id).maybeSingle();
    if (!conv?.opportunity_id) return;
    const { data: opp } = await db.from("opportunities").select("*").eq("id", conv.opportunity_id).maybeSingle();
    if (!opp || opp.opened_at) return;
    // mail scanners open emails the moment they arrive: ignore the first 2 minutes
    if (opp.bot_last_at && Date.now() - new Date(opp.bot_last_at).getTime() < 120000) return;
    const now = new Date().toISOString();
    const { data: first } = await db.from("opportunities").update({ opened_at: now }).eq("id", opp.id).is("opened_at", null).select("id");
    if (!first?.length) return;
    await db.from("email_log").update({ opened_at: now }).eq("opportunity_id", opp.id).is("opened_at", null);
    await logEvent(conv, "opened", "Opened the bot's email");
    const s = await getSettings();
    if (s.hot_alerts === false || conv.outcome === "lead") return;
    const who = opp.contact_name || opp.org_name || conv.contact_email;
    const phone = String(opp.contact_phone ?? "").trim();
    await alert(s, "info", `👀 ${who} just opened your email`,
      `${opp.title ?? ""}\n${phone ? `Good moment to call: ${phone}` : "The bot will follow up. You can also reply yourself from Conversations."}`, `/conversations?c=${conv.id}`);
  });
}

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
  // the timeline so far (emails, follow-ups) now belongs to this lead
  await db.from("lead_events").update({ lead_id: data.id }).eq("conversation_id", conv.id).is("lead_id", null);
  await db.from("owner_questions").update({ lead_id: data.id }).eq("conversation_id", conv.id).is("lead_id", null);
  await logEvent(conv, "lead", "Became a lead");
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

// ───────────── a reply arrived ─────────────
const INTENT_LABEL: Record<string, string> = {
  book: "Picked a call time", interested: "Interested", question: "Asked a question", ask_owner: "Asked something the bot must check with you",
  later: "Not now — check back later", not_interested: "Not interested", unsubscribe: "Asked not to be contacted",
  auto_reply: "Automatic reply", bounce: "Email bounced", other: "Unclear reply",
};

// a time the client proposed: Mon–Sat, 9:30–18:30 India time, ≥ 2 h ahead, within 30 days, nobody booked then
async function freeTime(iso: string): Promise<Slot | null> {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts) || ts < Date.now() + 2 * 3600000 || ts > Date.now() + 30 * 86400000) return null;
  if (!workingHours(ts) || !workingHours(ts + 30 * 60000)) return null;
  const { data: clash } = await db.from("calls").select("id").eq("status", "scheduled")
    .gte("scheduled_at", new Date(ts - 29 * 60000).toISOString()).lte("scheduled_at", new Date(ts + 29 * 60000).toISOString()).limit(1);
  return clash?.length ? null : { iso: new Date(ts).toISOString(), label: fmtIST(ts) };
}

async function ownerFactsFor(convId: string): Promise<string[]> {
  const { data } = await db.from("owner_questions").select("question, answer").eq("conversation_id", convId).eq("status", "answered").order("answered_at");
  return (data ?? []).map((q: any) => `Question: ${q.question} — Our answer: ${q.answer}`);
}

async function handleReply(conv: any, raw: { text: string; subject: string; messageId?: string | null; from?: string | null; externalId?: string | null }) {
  const s = await getSettings();
  const k = await loadKnowledge();
  const { data: opp } = conv.opportunity_id ? await db.from("opportunities").select("*").eq("id", conv.opportunity_id).maybeSingle() : { data: null };
  const text = newPartOfReply(raw.text) || String(raw.text ?? "").trim().slice(0, 4000);
  if (!text) return { ignored: "empty" };

  // save the client's message once: a Gmail message carries its id, so a second check can't answer it twice
  const { error: dup } = await db.from("messages").insert({
    conversation_id: conv.id, role: "visitor", content: text, meta: { email: true, subject: raw.subject || undefined }, external_id: raw.externalId ?? null,
  });
  if (dup) {
    if ((dup as any).code === "23505") return { ignored: "already processed" };
    throw dup;
  }
  await db.from("conversations").update({
    last_message_at: new Date(Date.now()).toISOString(), unread: true, ...(raw.messageId ? { last_email_id: raw.messageId } : {}),
  }).eq("id", conv.id);
  if (raw.messageId) conv.last_email_id = raw.messageId;
  const link = `/conversations?c=${conv.id}`;
  const who = conv.contact_email;
  await logEvent(conv, "replied", `Client: ${text.replace(/\s+/g, " ").slice(0, 280)}`);

  // a late reply to a thread the bot had closed for silence: the client is back, the bot picks it up again
  // (not when they asked to be left alone: then only the team is told)
  if (conv.status === "closed") {
    const { data: blocked } = await db.from("do_not_contact").select("email").eq("email", who).maybeSingle();
    if (!blocked) {
      await db.from("conversations").update({ status: "bot", outcome: null }).eq("id", conv.id);
      conv.status = "bot";
      if (opp && opp.status === "waste") {
        await db.from("opportunities").update({ status: "contacted", bot_stage: "talking", waste_reason: null }).eq("id", opp.id);
        opp.status = "contacted";
      }
      await logEvent(conv, "replied", "Replied after the conversation was closed: reopened");
    }
  }

  // the team took over this conversation → just tell them
  if (conv.status !== "bot") {
    if (opp && ["emailed", "later"].includes(opp.bot_stage)) await db.from("opportunities").update({ bot_stage: "human" }).eq("id", opp.id);
    await alert(s, "info", `New email reply from ${who}`, text.slice(0, 300), link, true);
    return { handled_by: "team" };
  }
  // Brevo replies are matched by address; someone else writing in → the bot checks with the team first.
  // (Gmail replies are matched by their thread, so a colleague answering in the thread is fine.)
  const testTo = String(s.autopilot_test_email ?? "").trim().toLowerCase();
  const from = String(raw.from ?? "").toLowerCase();
  const knownSender = !!raw.externalId || !from || from === who || from === testTo || from.split("@")[1] === String(who).split("@")[1];

  const { data: hist } = await db.from("messages").select("role, content").eq("conversation_id", conv.id).order("created_at");
  const history = (hist ?? []).slice(0, -1);
  const botTurns = history.filter((m: any) => m.role === "bot").length;

  // offered times still valid? otherwise fresh ones
  const fresh = await upcomingSlots(s);
  const offered: Slot[] = (conv.bot_state?.slots ?? []).filter((x: Slot) => new Date(x.iso).getTime() > Date.now() + 3600000);
  const { data: lead0 } = conv.lead_id ? await db.from("leads").select("phone").eq("id", conv.lead_id).maybeSingle() : { data: null };
  const ctx = ctxFor(s, k, opp, offered.length ? offered : fresh, history, !!(lead0?.phone || opp?.contact_phone), conv.email_token, await ownerFactsFor(conv.id));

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
  const toOwner = (why: string) => {
    d.intent = "ask_owner";
    d.reply = holdingReply(ctx);
    d.summary = `${why}${d.summary ? ` — ${d.summary}` : ""}`;
  };
  if (!knownSender && !["bounce", "auto_reply"].includes(d.intent)) toOwner(`The reply came from ${from}, not ${who}`);
  // a long back-and-forth without progress: the team has a look (the bot still answers)
  if (botTurns >= 10 && ["question", "other", "interested"].includes(d.intent)) toOwner("Long conversation without a call booked");

  // the client proposed their own time: book it when it's free, else offer the nearest free times
  if (d.intent === "interested" && d.requestedIso) {
    const own = await freeTime(d.requestedIso);
    if (own) {
      ctx.slots = [own, ...ctx.slots.filter((x) => x.iso !== own.iso)].slice(0, 3);
      d.intent = "book";
      d.slotIndex = 0;
      d.reply = ruleReply("book", ctx, { slot: own, phone: d.phone });
    } else if (ctx.slots.length) {
      d.reply = `Thank you! Unfortunately ${fmtIST(new Date(d.requestedIso).getTime())} doesn't work on our side. Could one of these times work instead (India time)? Just reply with 1, 2 or 3:\n\n${slotList(ctx.slots)}`;
      d.requestedTime = null;
    }
  }

  const closeAsWaste = async (reason: string, block: boolean) => {
    if (block && who) await db.from("do_not_contact").upsert({ email: who, reason: reason.slice(0, 300) });
    if (opp) await db.from("opportunities").update({ status: "waste", bot_stage: "waste", waste_reason: reason.slice(0, 300) }).eq("id", opp.id);
    await db.from("conversations").update({ status: "closed", outcome: "waste" }).eq("id", conv.id);
    if (conv.lead_id) await db.from("leads").update({ stage: "lost", close_reason: reason.slice(0, 300) }).eq("id", conv.lead_id).neq("stage", "won");
    await logEvent(conv, "lost", reason);
  };
  const send = async (reply: string, attachments?: Attachment[]) => {
    if (!reply) return;
    const subject = reSubject(raw.subject || conv.email_subject || "Your requirement");
    const sent = await sendToClient(s, conv, { subject, paragraphs: toParagraphs(reply), attachments, inReplyTo: raw.messageId ?? conv.last_email_id });
    await addMessage(conv.id, "bot", reply, { email: true, subject, by: d.by, intent: d.intent, via: sent.via });
    await db.from("conversations").update({ unread: d.intent === "ask_owner" }).eq("id", conv.id);
    await logEmail({ to_email: who, subject, kind: "autopilot", step: "reply", opportunity_id: opp?.id ?? null, sent_by: "autopilot", provider_id: sent.id });
  };
  const setOpp = (patch: any) => (opp ? db.from("opportunities").update({ bot_last_at: new Date(Date.now()).toISOString(), ...patch }).eq("id", opp.id) : Promise.resolve());
  const understood = () => logEvent(conv, "understood", `${INTENT_LABEL[d.intent] ?? d.intent}${d.summary ? `: ${d.summary}` : ""}`, { intent: d.intent, by: d.by });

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
      await understood();
      await send(d.reply);
      await closeAsWaste(`Not interested${d.summary ? `: ${d.summary}` : ""}`, true);
      await alert(s, "info", `Not interested: ${who}`, `${opp?.title ?? ""}\nMoved to Waste.`, link);
      return { intent: d.intent };
    case "book": {
      const slot = ctx.slots[d.slotIndex ?? -1];
      const { data: clash } = slot ? await db.from("calls").select("id").eq("status", "scheduled").eq("scheduled_at", slot.iso).limit(1) : { data: [1] };
      if (!slot || clash?.length) {
        // that time was just taken → offer fresh times
        d.intent = "interested";
        ctx.slots = fresh;
        d.reply = `Sorry, that time was just booked. ${ruleReply("interested", ctx, { phone: d.phone })}`;
        break;
      }
      await understood();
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
        url: meet, organizer: String(viaGmail(s) ? s.gmail_address || s.sender_email : s.sender_email), attendee: who, company: s.company_name,
      });
      const invite = [{ name: "invite.ics", content: b64(ics) }];
      const linkLine = meet ? `Video call link (or we'll phone you): ${meet}\nA calendar invite is attached.` : "A calendar invite is attached.";
      await send(`${d.reply}\n\n${linkLine}`, invite);
      await setOpp({ bot_stage: "lead" });
      // the bot stays on the conversation (moving the time, questions before the call)
      await db.from("conversations").update({ outcome: "lead", bot_state: { slots: [] } }).eq("id", conv.id);
      await logEvent(conv, "booked", `Call booked for ${slot.label} (India time)`, { call_id: callRow?.id ?? null });
      await alert(s, "call_booked", `🎯 Bot booked a call: ${lead.name || lead.organization || who}`,
        `When: ${slot.label} (India time)${meet ? `\nVideo link: ${meet}` : ""}\n${contactCard(lead, conv, opp)}`, "/calls", true, invite);
      return { intent: "book", lead_id: lead.id };
    }
  }

  await understood();

  if (d.intent === "later") {
    const until = d.requestedIso && new Date(d.requestedIso).getTime() > Date.now() + 86400000
      ? d.requestedIso
      : new Date(Date.now() + Math.max(7, Number(s.later_days ?? 30)) * 86400000).toISOString();
    const { lead } = await saveLead(conv, opp, d, "qualified", k);
    await db.from("leads").update({ next_step: `Bot checks back${d.requestedTime ? `: ${d.requestedTime}` : ""}`, next_step_at: until, next_step_alerted: false }).eq("id", lead.id);
    await send(d.reply);
    await setOpp({ bot_stage: "later" });
    await db.from("conversations").update({ outcome: "lead", bot_state: { ...(conv.bot_state ?? {}), slots: [], later_until: until } }).eq("id", conv.id);
    await logEvent(conv, "later", `Bot will check back on ${fmtIST(new Date(until).getTime())}`);
    return { intent: d.intent, lead_id: lead.id, check_back: until };
  }

  if (d.intent === "ask_owner") {
    const { lead } = await saveLead(conv, opp, d, "qualified", k);
    await send(d.reply);
    const question = (d.summary || text).replace(/\s+/g, " ").trim().slice(0, 1000);
    await db.from("owner_questions").insert({ conversation_id: conv.id, lead_id: lead.id, question });
    await setOpp({ bot_stage: "waiting_owner" });
    await db.from("conversations").update({ outcome: "lead", unread: true, bot_state: { ...(conv.bot_state ?? {}), slots: ctx.slots } }).eq("id", conv.id);
    await logEvent(conv, "asked_owner", `Bot asked the team: ${question}`);
    await alert(s, "info", `🙋 The bot needs your answer: ${lead.name || lead.organization || who}`,
      `Client wrote: ${text.slice(0, 400)}\n\nWhat the bot needs: ${question}\n\nThe client got a holding reply. Answer in Conversations and the bot replies for you.${aiError ? `\n\n(AI: ${aiError})` : ""}`, link, true);
    return { intent: d.intent, lead_id: lead.id, by: d.by, ai_error: aiError || undefined };
  }

  // interested / question: every real reply is a lead
  const { lead, created } = await saveLead(conv, opp, d, "qualified", k);
  if (d.intent === "interested" && d.requestedTime && !d.requestedIso) {
    await db.from("calls").insert({
      lead_id: lead.id, conversation_id: conv.id, name: lead.name, phone: lead.phone, email: who, organization: lead.organization,
      topic: opp?.title?.slice(0, 300) ?? null, scheduled_at: null, requested_time: d.requestedTime, status: "requested", booked_via: "autopilot",
    });
  }
  await send(d.reply);
  await setOpp({ bot_stage: d.intent === "question" ? "talking" : "lead" });
  await db.from("conversations").update({ outcome: "lead", bot_state: { ...(conv.bot_state ?? {}), slots: ctx.slots } }).eq("id", conv.id);
  if (created || (d.intent === "interested" && d.requestedTime && !d.requestedIso)) {
    await alert(s, "call_booked",
      d.requestedTime ? `📞 Call requested by ${lead.name || lead.organization || who}` : `🔥 New lead from the bot: ${lead.name || lead.organization || who}`,
      `${d.requestedTime ? `Asked for: ${d.requestedTime} — the bot will confirm; you can also set the time in Calls\n` : `${INTENT_LABEL[d.intent]}. The bot is handling the conversation.\n`}${contactCard(lead, conv, opp)}`,
      link, true);
  }
  return { intent: d.intent, lead_id: lead.id, by: d.by, ai_error: aiError || undefined };
}

// ───────────── the team answers the bot's question ─────────────
async function ownerAnswer(body: any, user: string) {
  const answer = String(body.answer ?? "").trim().slice(0, 4000);
  if (!answer) return { error: "Write the answer first." };
  const { data: q } = await db.from("owner_questions").select("*").eq("id", body.question_id).maybeSingle();
  if (!q) return { error: "Question not found." };
  if (q.status !== "open") return { error: "This question was already answered." };
  const { data: conv } = await db.from("conversations").select("*").eq("id", q.conversation_id).maybeSingle();
  if (!conv) return { error: "Conversation not found." };
  const s = await getSettings();
  const problem = await configProblem(s);
  if (problem) return { error: problem };
  const { data: blocked } = await db.from("do_not_contact").select("email").eq("email", conv.contact_email).maybeSingle();
  if (blocked) return { error: `${conv.contact_email} asked not to be contacted.` };

  // claim it, so two clicks never send twice
  const { data: claimed } = await db.from("owner_questions").update({ status: "answered", answer, answered_at: new Date(Date.now()).toISOString(), answered_by: user })
    .eq("id", q.id).eq("status", "open").select("id");
  if (!claimed?.length) return { error: "This question was already answered." };

  const k = await loadKnowledge();
  const { data: opp } = conv.opportunity_id ? await db.from("opportunities").select("*").eq("id", conv.opportunity_id).maybeSingle() : { data: null };
  const { data: hist } = await db.from("messages").select("role, content").eq("conversation_id", conv.id).order("created_at");
  const ctx = ctxFor(s, k, opp, [], hist ?? [], false, conv.email_token, await ownerFactsFor(conv.id));

  // the bot writes the reply from the team's answer; the team's own words if the AI can't do it safely
  let reply = "";
  let by = "team words";
  const ai = await loadAIConfig(db).catch(() => null);
  if (ai) {
    try {
      const out = String(await aiChat(ai, ownerAnswerPrompt(ctx, q.question, answer), { maxTokens: 500, timeoutMs: 40000 }) ?? "").trim();
      if (safeAiReply(out, ctx)) { reply = out; by = "ai"; }
    } catch (e) {
      console.error("owner answer AI", e);
    }
  }
  if (!reply) reply = answer;

  const subject = reSubject(conv.email_subject ?? "Your question");
  try {
    const sent = await sendToClient(s, conv, { subject, paragraphs: toParagraphs(reply) });
    await addMessage(conv.id, "bot", reply, { email: true, subject, owner_answer: true, by, answered_by: user, via: sent.via });
    await db.from("conversations").update({ unread: false }).eq("id", conv.id);
    await logEmail({ to_email: conv.contact_email, subject, kind: "autopilot", step: "reply", opportunity_id: conv.opportunity_id, sent_by: user, provider_id: sent.id });
  } catch (e) {
    await db.from("owner_questions").update({ status: "open", answer: null, answered_at: null, answered_by: null }).eq("id", q.id);
    return { error: (e as Error).message };
  }
  if (opp?.bot_stage === "waiting_owner") await db.from("opportunities").update({ bot_stage: "talking", bot_last_at: new Date(Date.now()).toISOString() }).eq("id", opp.id);
  await logEvent(conv, "owner_answered", `${user} answered: ${answer.slice(0, 300)}`);
  // the bot learns: the same question from any client gets this answer from now on
  let saved = false;
  if (body.save_for_all === true) {
    const { error: fe } = await db.from("faqs").insert({ question: String(q.question).slice(0, 500), answer });
    saved = !fe;
  }
  await db.from("alerts").update({ read: true }).eq("link", `/conversations?c=${conv.id}`).eq("read", false).then(() => {}, () => {});
  return { ok: true, sent: reply, by, saved_as_faq: saved };
}

// ───────────── read new Gmail replies (every 3 minutes) ─────────────
async function checkReplies() {
  const s = await getSettings();
  if (!viaGmail(s)) return { skipped: "Emails are sent through Brevo, not Gmail." };
  if (s.gmail_error) return { skipped: `Gmail needs to be connected again: ${s.gmail_error}` };
  let gm: Gmail;
  try {
    gm = await gmailFor(s);
  } catch (e) {
    return { skipped: (e as Error).message };
  }
  const out: any = { seen: 0, replies: 0, results: [] as any[] };
  try {
    let ids: string[] = [];
    let nextHistory: string | null = null;
    if (s.gmail_history_id) {
      const h = await gm.history(String(s.gmail_history_id));
      if (h.expired) ids = await gm.recent("in:inbox newer_than:3d");
      else { ids = h.ids; nextHistory = h.historyId; }
    } else {
      ids = await gm.recent("in:inbox newer_than:3d");
    }
    if (!nextHistory) nextHistory = (await gm.profile()).historyId;

    const dl = deadline();
    const me = (gm.address || String(s.gmail_address ?? "")).toLowerCase();
    const msgs: any[] = [];
    for (const id of ids.slice(0, 60)) {
      if (!dl.enough(30000)) break;
      const { data: seen } = await db.from("messages").select("id").eq("external_id", id).limit(1);
      if (seen?.length) continue;
      const m = await gm.getMessage(id).catch(() => null);
      if (!m || (m.labelIds ?? []).includes("SENT") || (m.labelIds ?? []).includes("DRAFT")) continue;
      if (plainAddress(headerOf(m.payload, "From")) === me) continue;
      msgs.push(m);
    }
    msgs.sort((a, b) => Number(a.internalDate ?? 0) - Number(b.internalDate ?? 0)); // oldest first
    out.seen = msgs.length;

    for (const m of msgs) {
      if (!dl.enough(25000)) { out.time_limit = true; nextHistory = null; break; } // read the rest next time
      const { data: conv } = await db.from("conversations").select("*").eq("channel", "email").eq("gmail_thread_id", m.threadId).maybeSingle();
      if (!conv) continue; // not a thread the bot started
      try {
        const r = await handleReply(conv, {
          text: messageText(m.payload), subject: headerOf(m.payload, "Subject"),
          messageId: headerOf(m.payload, "Message-ID") || null, from: plainAddress(headerOf(m.payload, "From")), externalId: m.id,
        });
        await gm.markHandled(m.id);
        out.replies++;
        out.results.push({ conversation: conv.id, ...r });
      } catch (e) {
        console.error("reply", e);
        await alert(s, "info", `Reply from ${conv.contact_email} needs you`, `The bot hit a problem: ${(e as Error).message}`, `/conversations?c=${conv.id}`, true);
        out.results.push({ conversation: conv.id, error: (e as Error).message });
      }
    }
    await db.from("bot_settings").update({ ...(nextHistory ? { gmail_history_id: nextHistory } : {}), gmail_checked_at: new Date(Date.now()).toISOString() }).eq("id", 1);
  } catch (e) {
    if (e instanceof GmailAuthError) await gmailBroken(s, e.message);
    return { error: (e as Error).message, ...out };
  }
  return out;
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
  const sent = await sendToClient(s, conv, { subject, paragraphs: toParagraphs(text) });
  await db.from("messages").insert({ conversation_id: conv.id, role: "agent", content: text, meta: { email: true, subject, by: user, via: sent.via } });
  await logEvent(conv, "team", `${user} wrote to the client`);
  await db.from("conversations").update({ status: "human", unread: false, last_message_at: new Date(Date.now()).toISOString() }).eq("id", conv.id);
  await logEmail({ to_email: conv.contact_email, subject, kind: "autopilot", step: "manual", opportunity_id: conv.opportunity_id, sent_by: user, provider_id: sent.id });
  return { ok: true, test_mode: sent.testMode };
}

// ───────────── "Write email" on Opportunities: the team writes the first email, the bot handles the replies ─────────────
async function manualSend(body: any, user: string) {
  const to = String(body.to ?? "").trim().toLowerCase();
  const subject = String(body.subject ?? "").trim().slice(0, 200);
  const text = String(body.body ?? "").trim().slice(0, 8000);
  if (!EMAIL_RE.test(to)) return { error: "Enter a valid email address." };
  if (!subject || !text) return { error: "Write a subject and a message." };
  const { data: opp } = await db.from("opportunities").select("*").eq("id", body.opportunity_id).maybeSingle();
  if (!opp) return { error: "Opportunity not found." };
  const s = await getSettings();
  const problem = await configProblem(s);
  if (problem) return { error: problem };
  const { data: blocked } = await db.from("do_not_contact").select("email").eq("email", to).maybeSingle();
  if (blocked) return { error: `${to} asked not to be contacted.` };
  const { count } = await db.from("email_log").select("id", { count: "exact", head: true }).eq("kind", "opportunity").gte("created_at", istMidnightIso());
  if ((count ?? 0) >= Number(s.daily_email_limit ?? 100)) return { error: "Today's email limit is reached (Bot knowledge → Email)." };

  // one conversation per address: write into the existing thread when there is one
  let { data: conv } = await db.from("conversations").select("*").eq("channel", "email").eq("contact_email", to)
    .neq("status", "closed").order("last_message_at", { ascending: false }).limit(1).maybeSingle();
  if (!conv) {
    const token = token16();
    const { data, error } = await db.from("conversations").insert({
      visitor_id: `email-${token}`, channel: "email", status: "bot", opportunity_id: opp.id, contact_email: to, email_token: token,
      email_subject: subject, page_url: opp.url, unread: false, lead_id: opp.lead_id ?? null, bot_state: {},
    }).select().single();
    if (error) return { error: error.message };
    conv = data;
  }
  const sent = await sendToClient(s, conv, { subject: conv.gmail_thread_id ? reSubject(conv.email_subject ?? subject) : subject, paragraphs: toParagraphs(text), optOut: true });
  await db.from("messages").insert({ conversation_id: conv.id, role: "agent", content: sent.text, meta: { email: true, subject, by: user, via: sent.via } });
  await db.from("conversations").update({ status: "bot", unread: false, last_message_at: new Date(Date.now()).toISOString(), ...(sent.via === "brevo" ? { last_email_id: sent.id || null } : {}) }).eq("id", conv.id);
  const now = new Date(Date.now()).toISOString();
  await db.from("opportunities").update({
    status: "contacted", bot_stage: "emailed", conversation_id: conv.id, sent_at: now, bot_last_at: now, followups: 0,
    ...(opp.contact_email ? {} : { contact_email: to }),
  }).eq("id", opp.id);
  await logEmail({ to_email: to, subject, kind: "opportunity", step: "manual", opportunity_id: opp.id, sent_by: user, provider_id: sent.id });
  await logEvent(conv, "emailed", `${user} sent the first email: “${subject}”`);
  return { ok: true, conversation_id: conv.id, test_mode: sent.testMode };
}

// ───────────── Connect Gmail ─────────────
const gmailRedirect = () => `${SUPABASE_URL}/functions/v1/autopilot/gmail_callback`;
const openPixelUrl = (token: string) => `${SUPABASE_URL}/functions/v1/autopilot/open?c=${token}`;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function readSecret(name: string): Promise<string> {
  const { data } = await db.from("app_secrets").select("secret").eq("name", name).maybeSingle();
  return String(data?.secret ?? "").trim();
}
const putSecret = (name: string, secret: string) => db.from("app_secrets").upsert({ name, secret, updated_at: new Date(Date.now()).toISOString() });

async function gmailStatus() {
  const s = await getSettings();
  const [id, secret, refresh] = await Promise.all([readSecret("google_client_id"), readSecret("google_client_secret"), readSecret("gmail_refresh_token")]);
  return {
    has_client: !!(id && secret), client_id: id ? `${id.slice(0, 12)}…` : null, connected: !!refresh, email_via: s.email_via ?? "brevo",
    address: s.gmail_address ?? null, error: s.gmail_error ?? null, checked_at: s.gmail_checked_at ?? null, redirect_uri: gmailRedirect(),
  };
}

async function gmailSaveClient(body: any) {
  const id = String(body.client_id ?? "").trim();
  const secret = String(body.client_secret ?? "").trim();
  if (!/\.apps\.googleusercontent\.com$/.test(id)) return { error: "The Client ID ends with .apps.googleusercontent.com (Google Cloud → APIs & Services → Credentials)." };
  if (secret.length < 10) return { error: "Paste the Client secret too." };
  await putSecret("google_client_id", id);
  await putSecret("google_client_secret", secret);
  return { ok: true };
}

async function gmailAuthUrl(member: TeamUser) {
  const id = await readSecret("google_client_id");
  if (!id) return { error: "Save the Google Client ID and secret first." };
  if (!CRON_SECRET) return { error: "Add the CRON_SECRET secret in Supabase first." };
  if (!SITE_URL) return { error: "Add the SITE_URL secret in Supabase first." };
  const state = `${member.org_id}.${await webhookKey(CRON_SECRET, `gmail:${member.org_id}`)}`;
  return { url: authUrl(id, gmailRedirect(), state), redirect_uri: gmailRedirect() };
}

// Google sends the owner back here (no login): the signed "state" says which organisation
async function gmailCallback(url: URL): Promise<Response> {
  const back = (q: string) => new Response(null, { status: 302, headers: { Location: `${SITE_URL}/settings/knowledge?${q}#email` } });
  const fail = (m: string) => back(`gmail_error=${encodeURIComponent(m.slice(0, 200))}`);
  if (url.searchParams.get("error")) return fail(`Google: ${url.searchParams.get("error")}`);
  const code = url.searchParams.get("code") ?? "";
  const [org, key] = String(url.searchParams.get("state") ?? "").split(".");
  if (!code || !UUID_RE.test(org ?? "") || !(await validWebhookKey(key ?? "", CRON_SECRET, `gmail:${org}`))) return fail("This link is not valid. Press Connect Gmail again.");
  try {
    return await runAsOrg(org, async () => {
      const [id, secret] = await Promise.all([readSecret("google_client_id"), readSecret("google_client_secret")]);
      if (!id || !secret) return fail("Save the Google Client ID and secret first.");
      const tok = await exchangeCode(code, id, secret, gmailRedirect());
      await putSecret("gmail_refresh_token", tok.refresh_token);
      gmailCache = null;
      const gm = await gmailClient(db);
      const p = await gm!.profile();
      await db.from("bot_settings").update({ email_via: "gmail", gmail_address: p.emailAddress, gmail_history_id: p.historyId, gmail_error: null }).eq("id", 1);
      return back(`gmail=connected&address=${encodeURIComponent(p.emailAddress)}`);
    });
  } catch (e) {
    console.error("gmail callback", e);
    return fail((e as Error).message);
  }
}

async function gmailTest(member: TeamUser) {
  const s = await getSettings();
  if (!viaGmail(s)) return { error: "Connect Gmail first." };
  const gm = await gmailFor(s);
  const { html, text } = renderEmail({
    paragraphs: ["Hello,", "This is a test from your PlinkMind Sales bot. This is how your emails to clients will look.", "When a client replies to an email the bot sent, the bot reads it within a few minutes and answers."],
    settings: s, cta: { label: "Pick a call time", url: `${SITE_URL}/chat` }, optOut: true,
  });
  await gm.send({ to: member.email, subject: "Test: how your bot's emails look", html, text, fromName: String(s.signer_name || s.sender_name || s.company_name || "") });
  return { ok: true, to: member.email };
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
const ADMIN_ACTIONS = new Set(["save_ai_key", "setup_brevo", "save_secret", "connect_tracking", "connect_replies", "test_calendar", "gmail_save_client", "gmail_auth_url", "gmail_disconnect"]);

Deno.serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET") {
    const url = new URL(req.url);
    if (url.pathname.endsWith("/gmail_callback")) return await gmailCallback(url);
    if (url.pathname.endsWith("/open")) {
      await emailOpened(String(url.searchParams.get("c") ?? "")).catch((e) => console.error("open", e));
      return new Response(PIXEL, { headers: { "content-type": "image/gif", "cache-control": "no-store, max-age=0" } });
    }
  }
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
      // read new Gmail replies of every organisation that sends through Gmail
      if (body?.action === "check_replies") return json(await runForOrgs(plain, body.org_id, () => checkReplies()));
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
      // Business profile → "Connect Brevo": key and sender in one step, checked with Brevo first
      case "setup_brevo": {
        const v = brevoInput(body);
        if ("error" in v) return json(v, 400);
        const problem = await brevoProblem(v);
        if (problem) return json({ error: problem }, 400);
        const { error: e1 } = await db.from("app_secrets").upsert({ name: "brevo_key", secret: v.key, updated_at: new Date(Date.now()).toISOString() });
        if (e1) return json({ error: e1.message }, 400);
        const { data: cur } = await db.from("bot_settings").select("has_secret, alert_emails").eq("id", 1).maybeSingle();
        const { error: e2 } = await db.from("bot_settings").update({
          has_secret: { ...(cur?.has_secret ?? {}), brevo_key: true }, sender_email: v.sender, email_via: "brevo",
          ...(v.name ? { sender_name: v.name } : {}),
          ...(String(cur?.alert_emails ?? "").trim() ? {} : { alert_emails: user }),
        }).eq("id", 1);
        if (e2) return json({ error: e2.message }, 400);
        const { data: started } = await plain.rpc("auto_start_companies", { p_org: member.org_id });
        return json({ ok: true, started: Number(started ?? 0) > 0 });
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
      case "check_replies":
        return json(await checkReplies());
      case "owner_answer": {
        const r = await ownerAnswer(body, user);
        return json(r, "error" in r ? 400 : 200);
      }
      case "manual_send": {
        const r = await manualSend(body, user);
        return json(r, "error" in r ? 400 : 200);
      }
      case "gmail_status":
        return json(await gmailStatus());
      case "gmail_save_client": {
        const r = await gmailSaveClient(body);
        return json(r, "error" in r ? 400 : 200);
      }
      case "gmail_auth_url": {
        const r = await gmailAuthUrl(member);
        return json(r, "error" in r ? 400 : 200);
      }
      case "gmail_disconnect":
        await db.from("app_secrets").delete().eq("name", "gmail_refresh_token");
        await db.from("bot_settings").update({ email_via: "brevo", gmail_error: null }).eq("id", 1);
        gmailCache = null;
        return json({ ok: true });
      case "gmail_test": {
        try { return json(await gmailTest(member)); } catch (e) { return json({ error: (e as Error).message }, 400); }
      }
    }
    return json({ error: "unknown action" }, 400);
  }
}
