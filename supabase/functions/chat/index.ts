// PlinkMind Sales — chat function (built-in bot, no paid AI, no API key needed)
//
// Deploy (CLI):        supabase functions deploy chat --no-verify-jwt
// Or in the browser:   Supabase → Edge Functions → create "chat" → paste index.ts + bot.ts → turn OFF "Verify JWT"
// Optional secrets:    BREVO_API_KEY + SITE_URL (team email alerts when a visitor books a call)
//
// Actions (POST JSON):
//   { action: "init", visitor_id, page_url? }   → conversation + messages (adds greeting on first visit)
//   { action: "send", visitor_id, message }      → saves message, bot replies (unless a human took over)
//   { action: "poll", visitor_id, since }        → new messages after `since` (for team replies)

import { createClient } from "npm:@supabase/supabase-js@2";
import {
  aiShouldHandle, aiSystemPrompt, applyAiTurn, BTN, botTurn, computeScore, extractContact, greetingReply, type Knowledge, parseAiTurn, type Reply,
  type Slot, type TurnResult,
} from "./bot.ts";
import { aiChat, loadAIConfig } from "./ai.ts";
import { addToGoogleCalendar, b64, makeIcs, meetingLink } from "./extras.ts";
import { clientIp, type TeamUser, teamUser, withCors } from "./security.ts";
import { defaultOrgId, orgIdByPublicKey, runAsOrg, tenantClient } from "./tenant.ts";
import { emailKey } from "./email.ts";
import { type Incoming, metaPayloads, type OutReply, parseWebhook, sendMeta, sendWhatsApp, validSignature, waPayloads } from "./channels.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-hub-signature-256",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// "db" keeps every query inside the organisation of the current request (see tenant.ts)
const plain = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const db = tenantClient(plain);

// Which organisation a public request is for: the key in the widget / webhook
// address (?org=… or "org" in the body). No key = set up before organisations
// existed = the first organisation. A wrong key gets nothing.
const orgCache = new Map<string, { id: string | null; at: number }>();
// deno-lint-ignore no-explicit-any
async function requestOrg(req: Request, body: any): Promise<string | null> {
  const key = String(body?.org ?? new URL(req.url).searchParams.get("org") ?? "").trim();
  const hit = orgCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60000) return hit.id;
  const id = key ? await orgIdByPublicKey(plain, key) : await defaultOrgId(plain);
  if (orgCache.size > 500) orgCache.clear();
  orgCache.set(key, { id, at: Date.now() });
  return id;
}

const MAX_MSG_LEN = 2000;
const MAX_MSGS_PER_MINUTE = 10;
// per IP address, so inventing new visitor ids doesn't get around the limits
const IP_MSGS_PER_MINUTE = 30;
const IP_NEW_CHATS_PER_10_MIN = 8;
const IP_VIEWS_PER_MINUTE = 60;

class RateLimited extends Error {}

// true while the caller is within the limit. If 019_rate_limits.sql hasn't
// been run yet, the check is skipped so the chatbot keeps working.
async function rateOk(bucket: string, max: number, windowSeconds: number): Promise<boolean> {
  const { data, error } = await db.rpc("rate_hit", { p_bucket: bucket, p_max: max, p_window_seconds: windowSeconds });
  if (error) {
    console.warn("[rate] check skipped:", error.message);
    return true;
  }
  return data !== false;
}
const STAGE_ORDER = ["new", "qualified", "demo_booked", "proposal", "won", "lost"];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

// ───────────── Conversations & messages ─────────────
async function findConversation(visitorId: string) {
  const { data } = await db
    .from("conversations")
    .select("*")
    .eq("visitor_id", visitorId)
    .neq("status", "closed")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data;
}

async function getOrCreateConversation(visitorId: string, pageUrl?: string, ip?: string) {
  const existing = await findConversation(visitorId);
  if (existing) return existing;
  if (ip && !(await rateOk(`chat:conv:${ip}`, IP_NEW_CHATS_PER_10_MIN, 600))) throw new RateLimited();
  const { data, error } = await db
    .from("conversations")
    .insert({ visitor_id: visitorId, page_url: typeof pageUrl === "string" ? pageUrl.slice(0, 500) : null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function listMessages(conversationId: string, since?: string) {
  let q = db
    .from("messages")
    .select("id, role, content, meta, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });
  if (since) q = q.gt("created_at", since);
  const { data } = await q;
  return data ?? [];
}

async function addMessage(conversationId: string, role: string, content: string, meta: unknown = null) {
  const { data, error } = await db
    .from("messages")
    .insert({ conversation_id: conversationId, role, content, meta })
    .select("id, role, content, meta, created_at")
    .single();
  if (error) throw error;
  await db.from("conversations").update({ last_message_at: new Date().toISOString(), unread: true }).eq("id", conversationId);
  return data;
}

const addBotReply = (conversationId: string, r: Reply) =>
  addMessage(conversationId, "bot", r.content, r.options?.length ? { options: r.options } : null);

// ───────────── Knowledge ─────────────
async function loadKnowledge(): Promise<Knowledge> {
  const [s, o, e, f] = await Promise.all([
    db.from("bot_settings").select("*").eq("id", 1).maybeSingle(),
    db.from("offerings").select("*").eq("active", true).order("created_at"),
    db
      .from("events")
      .select("*")
      .eq("active", true)
      .gte("start_at", new Date(Date.now() - 6 * 3600000).toISOString())
      .order("start_at")
      .limit(20),
    db.from("faqs").select("*").order("created_at").limit(200),
  ]);
  return { settings: s.data ?? {}, offerings: o.data ?? [], events: e.data ?? [], faqs: f.data ?? [], slots: await upcomingSlots(s.data) };
}

// ───────────── Leads ─────────────
// Tracking ref from the page a visitor came from: /schools?ref=seq-a or /chat?page=seq-a
function refFrom(pageUrl?: string | null): string | null {
  if (!pageUrl) return null;
  if (/^[\w-]{2,40}$/.test(pageUrl)) return pageUrl;
  try {
    const r = new URL(pageUrl).searchParams.get("ref");
    return r && /^[\w-]{1,40}$/.test(r) ? r : null;
  } catch {
    return null;
  }
}

// deno-lint-ignore no-explicit-any
async function getLead(conv: any) {
  if (!conv.lead_id) return null;
  const { data } = await db.from("leads").select("*").eq("id", conv.lead_id).maybeSingle();
  return data;
}

// Saves a patch from the bot onto this conversation's lead (creates it on first useful detail).
// deno-lint-ignore no-explicit-any
async function saveLead(conv: any, existing: any, patch: Record<string, unknown>, source?: string) {
  const { notes_append, requirement_append, stage, ...fields } = patch as Record<string, any>;
  if (!Object.keys(fields).length && !notes_append && !requirement_append && !stage) return existing;

  const update: Record<string, unknown> = { ...fields };
  if (notes_append) update.notes = [existing?.notes, notes_append].filter(Boolean).join("\n");
  if (requirement_append) {
    update.requirement = [existing?.requirement, requirement_append].filter(Boolean).join("\n").slice(-2000);
  }
  const current = existing?.stage ?? "new";
  if (stage && current !== "lost" && STAGE_ORDER.indexOf(stage) > STAGE_ORDER.indexOf(current)) update.stage = stage;
  update.score = Math.max(existing?.score ?? 0, computeScore({ ...(existing ?? {}), ...update }));

  if (existing) {
    const { data } = await db.from("leads").update(update).eq("id", existing.id).select().single();
    return data ?? existing;
  }
  const ref = refFrom(conv.page_url);
  if (ref) update.notes = [update.notes, `Came from link ref: ${ref}`].filter(Boolean).join("\n");
  const fromOutreach = !!ref && /^(seq-|dm|community)/.test(ref);
  const fromFinder = !!ref && /^opp/.test(ref);
  const { data, error } = await db
    .from("leads")
    .insert({ ...update, source: fromFinder ? "finder" : fromOutreach ? "outreach" : (source ?? conv.channel ?? "website") })
    .select()
    .single();
  if (error) {
    console.error(error);
    return null;
  }
  await db.from("conversations").update({ lead_id: data.id }).eq("id", conv.id);
  conv.lead_id = data.id;
  if (fromFinder) await linkOpportunity(ref, data.id).catch((e) => console.error(e));
  return data;
}

// ───────────── Calls booked by the chatbot ─────────────
const IST_OFFSET = 330 * 60000;
const fmtIST = (ts: number) =>
  new Date(ts).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

// Next 3 free call times: working days (Mon–Sat), at the hours set in Bot knowledge, at least 2 hours from now
// deno-lint-ignore no-explicit-any
async function upcomingSlots(settings: any): Promise<Slot[]> {
  const hours = String(settings?.call_hours ?? "11:00,15:00,17:00")
    .split(",").map((x) => x.trim()).filter((x) => /^\d{1,2}:\d{2}$/.test(x)).sort();
  if (!hours.length) return [];
  const now = Date.now();
  const { data: taken } = await db.from("calls").select("scheduled_at").eq("status", "scheduled").gte("scheduled_at", new Date(now).toISOString());
  const busy = new Set((taken ?? []).map((c) => new Date(c.scheduled_at).getTime()));
  const out: Slot[] = [];
  for (let d = 0; d < 14 && out.length < 3; d++) {
    const day = new Date(now + IST_OFFSET + d * 86400000); // India calendar date
    if (day.getUTCDay() === 0) continue; // Sunday
    for (const h of hours) {
      const [hh, mm] = h.split(":").map(Number);
      const ts = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hh, mm) - IST_OFFSET;
      if (ts < now + 2 * 3600000 || busy.has(ts)) continue;
      out.push({ iso: new Date(ts).toISOString(), label: fmtIST(ts) });
      if (out.length >= 3) break;
    }
  }
  return out;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Team alert email through Brevo (skipped quietly if email isn't set up yet)
// deno-lint-ignore no-explicit-any
async function emailTeam(settings: any, subject: string, text: string, attachments?: { name: string; content: string }[], toOverride?: string[]) {
  const key = await emailKey(db);
  const to = toOverride ?? String(settings?.alert_emails ?? "").split(/[,;\s]+/).filter((e) => EMAIL_RE.test(e));
  if (!key || !to.length || !EMAIL_RE.test(String(settings?.sender_email ?? ""))) return;
  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { name: settings.sender_name || "Sales team", email: settings.sender_email },
        to: to.map((email) => ({ email })),
        subject,
        textContent: text,
        ...(attachments?.length ? { attachment: attachments } : {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) await db.from("email_log").insert({ to_email: to.join(","), subject, kind: "alert", provider_id: String(data?.messageId ?? "") });
    else console.error("Brevo", res.status, data);
  } catch (e) {
    console.error("alert email failed", e);
  }
}

// deno-lint-ignore no-explicit-any
async function createCall(conv: any, lead: any, booking: NonNullable<TurnResult["booking"]>, k: Knowledge): Promise<string | null> {
  const offering = k.offerings.find((o) => o.id === lead?.offering_id);
  const topic = [booking.kind === "demo" ? "Demo" : null, offering?.name ?? lead?.interest].filter(Boolean).join(" · ") || null;
  const meet = booking.iso ? meetingLink(k.settings?.meeting_link_base, crypto.randomUUID().replace(/-/g, "").slice(0, 16)) : null;
  const { data: call, error } = await db.from("calls").insert({
    lead_id: lead?.id ?? null,
    conversation_id: conv.id,
    name: lead?.name ?? null,
    phone: lead?.phone ?? null,
    email: lead?.email ?? null,
    organization: lead?.organization ?? null,
    topic,
    scheduled_at: booking.iso,
    requested_time: booking.label,
    status: booking.iso ? "scheduled" : "requested",
    booked_via: "chatbot",
    meet_url: meet,
  }).select().single();
  if (error) { console.error(error); return null; }
  if (booking.replaces) await db.from("calls").update({ status: "cancelled" }).eq("id", booking.replaces).eq("conversation_id", conv.id);
  if (booking.iso) await addToGoogleCalendar(db, call, k.settings).catch((e) => console.error("calendar", e));

  const who = [call.name, call.organization].filter(Boolean).join(", ") || "A website visitor";
  const when = booking.iso ? `${booking.label} (India time)` : `asked for "${booking.label}" — set the time in Calls`;
  const title = booking.iso ? `New call booked: ${who}` : `Call requested: ${who}`;
  const body = [`When: ${when}`, call.phone && `Phone: ${call.phone}`, call.email && `Email: ${call.email}`, topic && `About: ${topic}`]
    .filter(Boolean).join("\n");
  const bodyFull = `${body}${meet ? `\nVideo link: ${meet}` : ""}`;
  await db.from("alerts").insert({ kind: "call_booked", title: booking.replaces ? `Call moved: ${who}` : title, body: bodyFull, link: "/meetings" });
  const site = (Deno.env.get("SITE_URL") ?? "").replace(/\/$/, "");
  // calendar invite (.ics) for the team, and for the visitor when they gave an email
  const invite = booking.iso && EMAIL_RE.test(String(k.settings?.sender_email ?? ""))
    ? [{ name: "invite.ics", content: b64(makeIcs({
        uid: call.id, startIso: booking.iso, title: `${k.settings?.company_name || "our company"} × ${call.organization || call.name || "call"}`,
        description: `Call about: ${topic ?? "your requirement"}${call.phone ? `\nPhone: ${call.phone}` : ""}`,
        url: meet, organizer: String(k.settings.sender_email), attendee: call.email, company: k.settings?.company_name,
      })) }]
    : undefined;
  await emailTeam(k.settings, `📞 ${title}`, `${title}\n\n${bodyFull}${site ? `\n\nOpen: ${site}/calls` : ""}`, invite);
  if (invite && call.email && EMAIL_RE.test(call.email)) {
    await emailTeam(k.settings, `Your call with ${k.settings?.company_name || "our company"} — ${booking.label}`,
      `Hello${call.name ? ` ${call.name}` : ""},\n\nYour call with ${k.settings?.company_name || "our company"} is confirmed for ${booking.label} (India time).` +
      `${meet ? `\nVideo call link (or we'll phone you): ${meet}` : ""}\nA calendar invite is attached.\n\nRegards,\n${k.settings?.company_name || "our company"} team`,
      invite, [call.email]);
  }
  return meet;
}

// ───────────── AI model for questions the built-in bot doesn't understand ─────────────
// Only used when an AI model is set up in Bot knowledge. Answers only from your offerings and FAQs.
async function aiAnswer(question: string, convId: string, k: Knowledge): Promise<string | null> {
  const ai = await loadAIConfig(db).catch(() => null);
  if (!ai) return null;
  const s = k.settings ?? {};
  const facts = [
    ...k.offerings.slice(0, 12).map((o) => `- ${o.name}: ${String(o.description ?? "").slice(0, 300)}${o.use_cases ? ` Uses: ${String(o.use_cases).slice(0, 200)}.` : ""}${o.price_range ? ` Price: ${o.price_range}.` : ""}`),
    ...k.events.slice(0, 5).map((e) => `- Event: ${e.title} on ${new Date(e.start_at).toDateString()}${e.city ? ` in ${e.city}` : ""}`),
    ...k.faqs.slice(0, 25).map((f) => `Q: ${f.question} A: ${String(f.answer ?? "").slice(0, 250)}`),
  ].join("\n");
  const { data: hist } = await db.from("messages").select("role, content").eq("conversation_id", convId).order("created_at", { ascending: false }).limit(8);
  const history = (hist ?? []).reverse().slice(0, -1).map((m) => ({ role: (m.role === "visitor" ? "user" : "assistant") as "user" | "assistant", content: String(m.content).slice(0, 800) }));
  try {
    const text = await aiChat(ai, [
      {
        role: "system",
        content: `You are the website chat assistant of ${s.company_name || "our company"}. ${s.about ?? ""}\nTone: ${s.tone ?? "friendly and concise"}\n` +
          `FACTS YOU MAY USE:\n${facts}\n\nRules: answer in under 80 words, plain text, in the visitor's language (English or Hinglish). ` +
          "Only use the facts above; never invent prices, dates or promises. If the facts don't answer it, say our team can help and suggest booking a call. No links.",
      },
      ...history,
      { role: "user", content: question.slice(0, 1500) },
    ], { maxTokens: 250, timeoutMs: 25000 });
    const t = text.trim();
    if (t.length < 5 || t.length > 1200 || /https?:\/\//i.test(t)) return null;
    // an amount of money that isn't in your facts → don't send it
    const known = facts.replace(/[^\d]/g, " ");
    for (const m of t.match(/(₹|rs\.?|inr|\$)\s?[\d,.]+|[\d,.]+\s?(lakh|lac|crore)/gi) ?? []) {
      if (!known.includes(m.replace(/[^\d]/g, ""))) return null;
    }
    return t;
  } catch (e) {
    console.error("AI answer failed", e);
    await logAiFailure(e);
    return null;
  }
}

// A visitor who came from an Autopilot email link (/chat?page=opp-<token>) → mark that opportunity as a lead
async function linkOpportunity(ref: string | null, leadId: string) {
  const token = ref?.match(/^opp-([a-f0-9]{16})$/)?.[1];
  if (!token) return;
  const { data: ec } = await db.from("conversations").select("id, opportunity_id").eq("email_token", token).maybeSingle();
  if (!ec?.opportunity_id) return;
  await db.from("opportunities").update({ lead_id: leadId, bot_stage: "lead", bot_last_at: new Date().toISOString() }).eq("id", ec.opportunity_id);
  await db.from("conversations").update({ lead_id: leadId, outcome: "lead" }).eq("id", ec.id);
}

// ───────────── One visitor message → the bot answers (website, Messenger, Instagram, WhatsApp) ─────────────
// deno-lint-ignore no-explicit-any
async function processText(conv: any, text: string, extraLead: Record<string, unknown> = {}) {
  const visitorMsg = await addMessage(conv.id, "visitor", text);
  const lead = await getLead(conv);

  // Handed to the team, but nobody has answered: the bot comes back instead of leaving the visitor waiting.
  if (conv.status === "human" && await teamIsSilent(conv)) {
    conv.status = "bot";
    conv.bot_state = { ...(conv.bot_state ?? {}), step: "menu", handoff_at: undefined };
    await db.from("conversations").update({ status: "bot", bot_state: conv.bot_state }).eq("id", conv.id);
    await addMessage(conv.id, "bot", "Our team hasn't been able to join yet, so I'm back to help. They'll still see this chat.");
  }

  if (conv.status === "bot") {
    // deno-lint-ignore no-explicit-any
    let k: any = null;
    try {
      k = await loadKnowledge();
      k.booked = await nextCallFor(conv);
      const state = conv.bot_state ?? {};
      let result: TurnResult | null = null;
      // free text goes to the AI model first, when one is connected (Settings → Bot knowledge)
      if (k.settings?.bot_ai_first !== false && aiShouldHandle(text, state, k)) result = await aiTurn(text, conv.id, lead, state, k);
      const byAi = !!result;
      let answered = true;
      if (!result) {
        result = botTurn(text, state, lead, k);
        if (result.unknown) {
          const answer = await aiAnswer(text, conv.id, k);
          if (answer) {
            result.replies = [{ content: answer, options: [BTN.call, BTN.demo, BTN.all] }];
            result.state.fails = 0;
            result.leadPatch.requirement_append = result.leadPatch.requirement_append ?? text.slice(0, 300);
          } else answered = false;
        }
      }
      // A question alone shouldn't create a lead: keep it aside until the visitor shares something real.
      const patch = { ...result.leadPatch } as Record<string, unknown>;
      // deno-lint-ignore no-explicit-any
      const st = result.state as any;
      if (!lead) {
        const onlyQuestion = Object.keys(patch).every((key) => key === "requirement_append");
        if (onlyQuestion) {
          if (patch.requirement_append) {
            st.pending_requirement = [st.pending_requirement, patch.requirement_append].filter(Boolean).join("\n").slice(-1500);
          }
          delete patch.requirement_append;
        } else if (st.pending_requirement) {
          patch.requirement_append = [st.pending_requirement, patch.requirement_append].filter(Boolean).join("\n");
          delete st.pending_requirement;
        }
      }
      // details the app already gave us (e.g. WhatsApp number and name)
      for (const [key, v] of Object.entries(extraLead)) if (v && !lead?.[key] && patch[key] === undefined) patch[key] = v;
      const saved = await saveLead(conv, lead, patch);
      const meet = result.booking ? await createCall(conv, saved ?? lead, result.booking, k) : null;
      if (meet) result.replies.splice(1, 0, { content: `📹 Video call link (or we'll phone you): ${meet}${(saved ?? lead)?.email ? "\nWe've emailed you a calendar invite." : ""}` });
      st.errors = 0;
      // what the Health Monitor reads to see where chats get lost
      if (byAi) st.ai_turns = Number(st.ai_turns ?? 0) + 1;
      if (!answered) {
        st.unknown = Number(st.unknown ?? 0) + 1;
        st.unanswered = [...(Array.isArray(st.unanswered) ? st.unanswered : []), text.slice(0, 120)].slice(-3);
      }
      if (result.handoff) st.handoff_at = new Date().toISOString();
      await db
        .from("conversations")
        .update({ bot_state: result.state, ...(result.handoff ? { status: "human" } : {}) })
        .eq("id", conv.id);
      if (result.handoff) {
        conv.status = "human";
        await db.from("alerts").insert({ kind: "info", title: `A visitor asked for a person${(saved ?? lead)?.name ? `: ${(saved ?? lead).name}` : ""}`, body: text.slice(0, 300), link: `/conversations?c=${conv.id}` });
      }
      for (const r of result.replies) await addBotReply(conv.id, r);
    } catch (e) {
      // Something failed on our side. The bot stays in the chat (it used to go silent for good).
      console.error(e);
      const errors = Number(conv.bot_state?.errors ?? 0) + 1;
      await db.from("agent_activity").insert({ agent: "sales_rep", level: "error", message: `Chatbot error: ${String((e as Error)?.message ?? e).slice(0, 300)}` }).then(() => {}, () => {});
      const phone = k?.settings?.contact_phone ? ` or call us at ${k.settings.contact_phone}` : "";
      if (errors >= 3) {
        await db.from("conversations").update({ status: "human", bot_state: { ...(conv.bot_state ?? {}), errors: 0, handoff_at: new Date().toISOString() } }).eq("id", conv.id);
        conv.status = "human";
        await addMessage(conv.id, "bot", `Sorry, I'm having trouble right now. A member of our team will reply here shortly${phone}.`);
      } else {
        await db.from("conversations").update({ bot_state: { ...(conv.bot_state ?? {}), errors } }).eq("id", conv.id);
        await addMessage(conv.id, "bot", `Sorry, something went wrong on my side. Could you send that again? You can also leave your phone number and we'll call you${phone}.`, { options: [BTN.call, BTN.all] });
      }
    }
  } else {
    // a human is handling this chat: still save any phone/email the visitor types
    const c = extractContact(text);
    const patch: Record<string, unknown> = {};
    if (c.phone && !lead?.phone) patch.phone = c.phone;
    if (c.email && !lead?.email) patch.email = c.email;
    for (const [key, v] of Object.entries(extraLead)) if (v && !lead?.[key] && patch[key] === undefined) patch[key] = v;
    await saveLead(conv, lead, patch);
  }
  return visitorMsg;
}

// How long the visitor waits for a person before the bot takes the chat back
const HUMAN_WAIT_MS = 10 * 60000;

// The chat is with the team, but no team member has written in it for a while and the
// last staff message is old: the visitor is waiting for nobody.
// deno-lint-ignore no-explicit-any
async function teamIsSilent(conv: any): Promise<boolean> {
  const { data: staff } = await db.from("messages").select("role, created_at").eq("conversation_id", conv.id)
    .in("role", ["bot", "agent"]).order("created_at", { ascending: false }).limit(20);
  const list = staff ?? [];
  const lastAgent = list.find((m) => m.role === "agent");
  // a team member replied in the last 2 hours: they are handling it
  if (lastAgent && Date.now() - new Date(lastAgent.created_at).getTime() < 2 * 3600000) return false;
  const since = conv.bot_state?.handoff_at ? new Date(conv.bot_state.handoff_at).getTime() : list[0] ? new Date(list[0].created_at).getTime() : 0;
  return Date.now() - since > HUMAN_WAIT_MS;
}

// This visitor's next call (booked or still to be confirmed), so the bot doesn't book a second one
// deno-lint-ignore no-explicit-any
async function nextCallFor(conv: any): Promise<{ id: string; label: string } | null> {
  const { data } = await db.from("calls").select("id, scheduled_at, requested_time, status").eq("conversation_id", conv.id)
    .in("status", ["scheduled", "requested"]).order("created_at", { ascending: false }).limit(3);
  const c = (data ?? []).find((x) => x.status === "requested" || (x.scheduled_at && new Date(x.scheduled_at).getTime() > Date.now()));
  if (!c) return null;
  return { id: c.id, label: c.scheduled_at ? `${fmtIST(new Date(c.scheduled_at).getTime())} (India time)` : `"${c.requested_time}" (to be confirmed by our team)` };
}

// The AI model leads the conversation; null when no model is connected or its answer isn't usable.
// deno-lint-ignore no-explicit-any
async function aiTurn(text: string, convId: string, lead: any, state: any, k: Knowledge): Promise<TurnResult | null> {
  const ai = await loadAIConfig(db).catch(() => null);
  if (!ai) return null;
  const { data: hist } = await db.from("messages").select("role, content").eq("conversation_id", convId).order("created_at", { ascending: false }).limit(12);
  const history = (hist ?? []).reverse().slice(0, -1)
    .map((m) => ({ role: (m.role === "visitor" ? "user" : "assistant") as "user" | "assistant", content: String(m.content).slice(0, 700) }));
  try {
    const raw = await aiChat(ai, [{ role: "system", content: aiSystemPrompt(k, lead) }, ...history, { role: "user", content: text.slice(0, 1500) }],
      { json: true, maxTokens: 350, timeoutMs: 25000 });
    const turn = parseAiTurn(raw);
    if (!turn) return null;
    // an amount of money that isn't in your facts → let the rules answer instead
    const known = JSON.stringify(k.offerings.map((o) => o.price_range ?? "")) + JSON.stringify(k.faqs.map((f) => f.answer ?? ""));
    for (const m of turn.reply.match(/(₹|rs\.?|inr|\$)\s?[\d,.]+|[\d,.]+\s?(lakh|lac|crore)/gi) ?? []) {
      if (!known.replace(/[^\d]/g, " ").includes(m.replace(/[^\d]/g, ""))) return null;
    }
    return applyAiTurn(turn, text, state, lead, k);
  } catch (e) {
    console.error("AI turn failed", e);
    await logAiFailure(e);
    return null;
  }
}

// The AI model didn't answer (wrong key, no credit, too slow…). Logged so the Health Monitor can say why.
async function logAiFailure(e: unknown) {
  await db.from("agent_activity").insert({ agent: "sales_rep", level: "warn", message: `Chatbot AI failed: ${String((e as Error)?.message ?? e).slice(0, 300)}` }).then(() => {}, () => {});
}

// ───────────── Facebook Messenger, Instagram and WhatsApp ─────────────
const PREFIX: Record<string, string> = { facebook: "fb", instagram: "ig", whatsapp: "wa" };

async function getSecret(name: string): Promise<string> {
  const { data } = await db.from("app_secrets").select("secret").eq("name", name).maybeSingle();
  return data?.secret ?? "";
}

// sends replies to the person on their app (with buttons)
// deno-lint-ignore no-explicit-any
async function deliver(conv: any, replies: OutReply[], settings: any) {
  const version = String(settings?.meta_api_version || "v25.0");
  if (conv.channel === "whatsapp") {
    const token = await getSecret("wa_token");
    const phoneId = String(settings?.wa_phone_number_id ?? "").trim();
    if (!token || !phoneId) throw new Error("WhatsApp is not connected: add the access token and Phone number ID in Bot knowledge → Channels.");
    for (const r of replies) for (const payload of waPayloads(r)) await sendWhatsApp({ version, token, phoneId, to: conv.external_id, payload });
  } else {
    const token = await getSecret("meta_page_token");
    if (!token) throw new Error("Facebook/Instagram is not connected: add the Page access token in Bot knowledge → Channels.");
    for (const r of replies) for (const message of metaPayloads(r, conv.channel)) await sendMeta({ version, token, recipient: conv.external_id, message });
  }
}

// The client answered the WhatsApp message the bot sent from an opportunity
// deno-lint-ignore no-explicit-any
async function outreachReplied(conv: any, ev: Incoming) {
  const { data: fresh } = await db.from("conversations").select("*").eq("id", conv.id).maybeSingle();
  const c = fresh ?? conv;
  await db.from("conversations").update({ bot_state: { ...(c.bot_state ?? {}), wa_replied: true } }).eq("id", c.id);
  const { data: opp } = await db.from("opportunities").select("*").eq("id", c.opportunity_id).maybeSingle();
  let leadId = c.lead_id ?? opp?.lead_id ?? null;
  if (!leadId) {
    const lead = await saveLead(c, null, {
      name: ev.name || opp?.contact_name || null, phone: ev.phone ? `+${ev.phone}` : opp?.contact_phone ?? null,
      organization: opp?.org_name ?? null, requirement: opp?.title ?? null, stage: "qualified",
      notes_append: `Replied on WhatsApp to the bot's message${opp?.url ? `\n${opp.url}` : ""}`,
    }, "finder");
    leadId = lead?.id ?? null;
  } else if (!c.lead_id) {
    await db.from("conversations").update({ lead_id: leadId }).eq("id", c.id);
  }
  if (opp) await db.from("opportunities").update({ status: "contacted", bot_stage: "lead", lead_id: leadId, waste_reason: null }).eq("id", opp.id);
  await db.from("lead_events").insert({ lead_id: leadId, conversation_id: c.id, opportunity_id: c.opportunity_id, kind: "reply", text: `Replied on WhatsApp: ${ev.text.slice(0, 300)}` });
  const who = ev.name || opp?.contact_name || opp?.org_name || `+${ev.externalId}`;
  await db.from("alerts").insert({ kind: "info", title: `💬 ${who} replied on WhatsApp`, body: `${opp?.title ?? ""}\n${ev.text.slice(0, 300)}`, link: `/inbox?c=${c.id}` });
}

async function handleIncoming(ev: Incoming) {
  const { data: settings } = await db.from("bot_settings").select("*").eq("id", 1).maybeSingle();
  if (settings?.channels_on && settings.channels_on[ev.channel] === false) return { skipped: "channel off" };

  // Meta can send the same message twice: handle each one once
  const { data: fresh } = await db.from("seen_items").upsert({ key: `mid:${ev.mid}`.slice(0, 1000) }, { onConflict: "key", ignoreDuplicates: true }).select("key");
  if (!fresh?.length) return { skipped: "duplicate" };

  const visitorId = `${PREFIX[ev.channel]}-${ev.externalId}`.slice(0, 100);
  let conv = await findConversation(visitorId);
  const isNew = !conv;
  if (!conv) {
    const { data, error } = await db.from("conversations").insert({
      visitor_id: visitorId, channel: ev.channel, external_id: ev.externalId, display_name: ev.name ?? null, page_url: ev.channel,
    }).select().single();
    if (error) throw error;
    conv = data;
  }
  const seen = { ...(settings?.channel_seen ?? {}), [ev.channel]: new Date().toISOString() };
  await db.from("bot_settings").update({ channel_seen: seen }).eq("id", 1);

  const { count } = await db.from("messages").select("id", { count: "exact", head: true })
    .eq("conversation_id", conv.id).eq("role", "visitor").gte("created_at", new Date(Date.now() - 60000).toISOString());
  if ((count ?? 0) >= MAX_MSGS_PER_MINUTE) return { skipped: "too many messages" };

  const wasHuman = conv.status !== "bot";
  const extra = { ...(ev.phone ? { phone: ev.phone } : {}), ...(ev.name ? { name: ev.name } : {}) };
  let visitorMsg;
  const hello = /^(hi+|hello|hey|hlo|helo|namaste|namaskar|good (morning|afternoon|evening)|hii+)\b/i.test(ev.text.trim()) && ev.text.trim().split(/\s+/).length <= 4;
  if (isNew && hello && conv.status === "bot") {
    // first "hi" → the greeting with the menu buttons
    visitorMsg = await addMessage(conv.id, "visitor", ev.text);
    await addBotReply(conv.id, greetingReply(await loadKnowledge()));
    if (ev.phone || ev.name) await saveLead(conv, null, extra);
  } else {
    visitorMsg = await processText(conv, ev.text, extra);
  }
  // a reply to the bot's WhatsApp outreach → this opportunity is now a lead
  if (conv.opportunity_id && conv.bot_state?.wa_outreach && !conv.bot_state?.wa_replied) {
    await outreachReplied(conv, ev).catch((e) => console.error("outreach reply", e));
  }

  const { data: botMsgs } = await db.from("messages").select("content, meta, role")
    .eq("conversation_id", conv.id).eq("role", "bot").gt("created_at", visitorMsg.created_at).order("created_at");
  const replies: OutReply[] = (botMsgs ?? []).map((m) => ({ content: m.content, options: m.meta?.options }));
  try {
    if (replies.length) await deliver(conv, replies, settings);
  } catch (e) {
    await db.from("alerts").insert({ kind: "info", title: `Could not reply on ${ev.channel}`, body: (e as Error).message, link: `/inbox?c=${conv.id}` });
    return { error: (e as Error).message };
  }
  if (wasHuman) {
    const who = ev.name || conv.display_name || ev.phone || "someone";
    await db.from("alerts").insert({ kind: "info", title: `New ${ev.channel === "whatsapp" ? "WhatsApp" : ev.channel === "instagram" ? "Instagram" : "Messenger"} message from ${who}`, body: ev.text.slice(0, 300), link: `/inbox?c=${conv.id}` });
  }
  return { ok: true, replies: replies.length };
}

async function metaWebhook(req: Request, raw: string) {
  const secret = await getSecret("meta_app_secret");
  if (!secret) {
    console.error("Meta webhook: add the App secret in Bot knowledge → Channels");
    return new Response("app secret missing", { status: 403, headers: cors });
  }
  if (!(await validSignature(raw, req.headers.get("x-hub-signature-256"), secret))) return new Response("bad signature", { status: 403, headers: cors });
  let body;
  try { body = JSON.parse(raw); } catch { return new Response("bad json", { status: 400, headers: cors }); }
  const events = parseWebhook(body).slice(0, 20);
  const work = (async () => {
    for (const ev of events) {
      try { await handleIncoming(ev); } catch (e) { console.error("incoming", e); }
    }
  })();
  // answer Meta at once (it expects a quick 200), keep working in the background
  if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(work);
  else await work;
  return new Response("EVENT_RECEIVED", { status: 200, headers: cors });
}

// a team member replies from the Inbox → sent on the person's app
async function teamSendSocial(member: TeamUser, body: any) {
  const text = String(body.text ?? "").trim().slice(0, 4000);
  if (!text) return json({ error: "Write a message first." }, 400);
  const { data: conv } = await db.from("conversations").select("*").eq("id", body.conversation_id).maybeSingle();
  if (!conv || !PREFIX[conv.channel] || !conv.external_id) return json({ error: "This conversation is not from Messenger, Instagram or WhatsApp." }, 400);
  const { data: settings } = await db.from("bot_settings").select("*").eq("id", 1).maybeSingle();
  try {
    await deliver(conv, [{ content: text }], settings);
  } catch (e) {
    return json({ error: (e as Error).message }, 400);
  }
  const { data: msg } = await db.from("messages").insert({ conversation_id: conv.id, role: "agent", content: text, meta: { by: member.email } }).select().single();
  await db.from("conversations").update({ status: "human", unread: false, last_message_at: new Date().toISOString() }).eq("id", conv.id);
  return json({ ok: true, message: msg });
}

// ───────────── HTTP handler ─────────────
Deno.serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  // Meta checks the webhook address once: answer with its challenge when the verify token matches
  if (req.method === "GET") {
    const q = new URL(req.url).searchParams;
    if (q.get("hub.mode") === "subscribe") {
      const org = await requestOrg(req, null);
      const s = org ? await runAsOrg(org, async () => (await db.from("bot_settings").select("meta_verify_token").eq("id", 1).maybeSingle()).data) : null;
      if (s?.meta_verify_token && q.get("hub.verify_token") === s.meta_verify_token) return new Response(q.get("hub.challenge") ?? "", { status: 200 });
      return new Response("verify token does not match", { status: 403 });
    }
    return json({ error: "POST only" }, 405);
  }
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  try {
    const raw = await req.text();
    // deno-lint-ignore no-explicit-any
    let body: any = {};
    try { body = JSON.parse(raw || "{}"); } catch { body = {}; }

    // messages from Messenger / Instagram / WhatsApp
    if (["page", "instagram", "whatsapp_business_account"].includes(body?.object)) {
      const org = await requestOrg(req, null);
      if (!org) return new Response("unknown organisation", { status: 404, headers: cors });
      return await runAsOrg(org, () => metaWebhook(req, raw));
    }
    if (body?.action === "team_send") {
      const member = await teamUser(db, req);
      if (!member) return json({ error: "not allowed" }, 401);
      return await runAsOrg(member.org_id, () => teamSendSocial(member, body));
    }

    const org = await requestOrg(req, body);
    if (!org) return json({ error: "This chat is not connected to an organisation. Copy the widget code again from Website widget." }, 404);
    return await runAsOrg(org, () => publicAction(req, body));
  } catch (e) {
    if (e instanceof RateLimited) return json({ error: "Too many new chats from your network. Please try again in a few minutes." }, 429);
    console.error(e);
    return json({ error: "server error" }, 500);
  }
}));

// The website chatbot and the marketing pages (no login), inside one organisation.
// deno-lint-ignore no-explicit-any
async function publicAction(req: Request, body: any): Promise<Response> {
  {
    const { action, visitor_id, message, page_url, since } = body ?? {};
    const ip = clientIp(req);
    if (typeof visitor_id !== "string" || !/^[\w-]{8,100}$/.test(visitor_id)) {
      return json({ error: "invalid visitor_id" }, 400);
    }

    if (action === "init") {
      const conv = await getOrCreateConversation(visitor_id, page_url, ip);
      let msgs = await listMessages(conv.id);
      if (!msgs.length) {
        await addBotReply(conv.id, greetingReply(await loadKnowledge()));
        msgs = await listMessages(conv.id);
      }
      return json({ status: conv.status, messages: msgs });
    }

    if (action === "poll") {
      const conv = await findConversation(visitor_id);
      if (!conv) return json({ messages: [], status: "closed" });
      return json({ status: conv.status, messages: await listMessages(conv.id, typeof since === "string" ? since : undefined) });
    }

    if (action === "send") {
      const text = typeof message === "string" ? message.trim().slice(0, MAX_MSG_LEN) : "";
      if (!text) return json({ error: "empty message" }, 400);
      if (!(await rateOk(`chat:msg:${ip}`, IP_MSGS_PER_MINUTE, 60))) return json({ error: "Too many messages. Please wait a minute." }, 429);

      const conv = await getOrCreateConversation(visitor_id, page_url, ip);

      const { count } = await db
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", conv.id)
        .eq("role", "visitor")
        .gte("created_at", new Date(Date.now() - 60000).toISOString());
      if ((count ?? 0) >= MAX_MSGS_PER_MINUTE) return json({ error: "Too many messages. Please wait a minute." }, 429);

      const visitorMsg = await processText(conv, text);

      return json({
        status: conv.status,
        messages: await listMessages(conv.id, new Date(new Date(visitorMsg.created_at).getTime() - 1).toISOString()),
      });
    }

    // Page view from a marketing page (for the Insights funnel and A/B test); one per visitor per page per 30 min
    if (action === "view") {
      const path = typeof body?.path === "string" ? body.path.slice(0, 100) : "";
      if (!/^\/[\w\-\/]*$/.test(path)) return json({ error: "invalid path" }, 400);
      if (!(await rateOk(`chat:view:${ip}`, IP_VIEWS_PER_MINUTE, 60))) return json({ ok: true });
      const variant = typeof body?.variant === "string" && /^[a-z]$/.test(body.variant) ? body.variant : null;
      const { count } = await db
        .from("page_views")
        .select("id", { count: "exact", head: true })
        .eq("visitor_id", visitor_id)
        .eq("path", path)
        .gte("created_at", new Date(Date.now() - 30 * 60000).toISOString());
      if ((count ?? 0) === 0) {
        await db.from("page_views").insert({ visitor_id, path, ref: refFrom(page_url), variant });
      }
      return json({ ok: true });
    }

    // Form on a marketing page (e.g. the schools toolkit download)
    if (action === "lead") {
      const f = body?.form ?? {};
      const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
      const name = str(f.name, 80);
      const org = str(f.organization, 200);
      const city = str(f.city, 80);
      const role = str(f.role, 80);
      const offer = str(f.offer, 200) || "Lead form";
      const contact = extractContact(`${str(f.phone, 40)} ${str(f.email, 120)}`);
      if (name.length < 2) return json({ error: "Please enter your name." }, 400);
      if (!contact.phone && !contact.email) return json({ error: "Please enter a valid phone number or email." }, 400);

      const conv = await getOrCreateConversation(visitor_id, page_url, ip);
      const { count } = await db
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", conv.id)
        .gte("created_at", new Date(Date.now() - 60000).toISOString());
      if ((count ?? 0) >= MAX_MSGS_PER_MINUTE) return json({ error: "Too many requests. Please wait a minute." }, 429);

      // match the offering the page is about (e.g. "education")
      let offeringId: string | null = null;
      let offeringName: string | null = null;
      const topic = str(f.offering_category, 60);
      if (topic) {
        const { data } = await db.from("offerings").select("id, name").ilike("category", `%${topic}%`).limit(1).maybeSingle();
        offeringId = data?.id ?? null;
        offeringName = data?.name ?? null;
      }

      const lead = await getLead(conv);
      const patch: Record<string, unknown> = {
        name,
        ...(contact.phone ? { phone: contact.phone } : {}),
        ...(contact.email ? { email: contact.email } : {}),
        ...(org ? { organization: org } : {}),
        ...(city ? { city } : {}),
        ...(offeringId ? { offering_id: offeringId, interest: offeringName } : {}),
        stage: "qualified",
        notes_append: `${offer}${role ? ` (role: ${role})` : ""}`,
      };
      await saveLead(conv, lead, patch, "landing");
      // shows up in the Inbox thread, so the team sees where this lead came from
      await addMessage(
        conv.id,
        "visitor",
        `[Form] ${offer}\nName: ${name}${role ? ` (${role})` : ""}${org ? `\nOrganisation: ${org}` : ""}${city ? `, ${city}` : ""}${contact.phone ? `\nPhone: ${contact.phone}` : ""}${contact.email ? `\nEmail: ${contact.email}` : ""}`,
      );
      return json({ ok: true });
    }

    return json({ error: "unknown action" }, 400);
  }
}
