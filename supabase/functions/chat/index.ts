// PlinkMind Sales — chat function (built-in bot, no paid AI, no API key needed)
//
// Deploy (CLI):        supabase functions deploy chat --no-verify-jwt
// Or in the browser:   Supabase → Edge Functions → create "chat" → paste index.ts + bot.ts → turn OFF "Verify JWT"
//
// Actions (POST JSON):
//   { action: "init", visitor_id, page_url? }   → conversation + messages (adds greeting on first visit)
//   { action: "send", visitor_id, message }      → saves message, bot replies (unless a human took over)
//   { action: "poll", visitor_id, since }        → new messages after `since` (for team replies)

import { createClient } from "npm:@supabase/supabase-js@2";
import { botTurn, computeScore, extractContact, greetingReply, type Knowledge, type Reply } from "./bot.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const MAX_MSG_LEN = 2000;
const MAX_MSGS_PER_MINUTE = 10;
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

async function getOrCreateConversation(visitorId: string, pageUrl?: string) {
  const existing = await findConversation(visitorId);
  if (existing) return existing;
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
  return { settings: s.data ?? {}, offerings: o.data ?? [], events: e.data ?? [], faqs: f.data ?? [] };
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
  const { data, error } = await db
    .from("leads")
    .insert({ ...update, source: fromOutreach ? "outreach" : (source ?? conv.channel ?? "website") })
    .select()
    .single();
  if (error) {
    console.error(error);
    return null;
  }
  await db.from("conversations").update({ lead_id: data.id }).eq("id", conv.id);
  conv.lead_id = data.id;
  return data;
}

// ───────────── HTTP handler ─────────────
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  try {
    const body = await req.json().catch(() => ({}));
    const { action, visitor_id, message, page_url, since } = body ?? {};
    if (typeof visitor_id !== "string" || !/^[\w-]{8,100}$/.test(visitor_id)) {
      return json({ error: "invalid visitor_id" }, 400);
    }

    if (action === "init") {
      const conv = await getOrCreateConversation(visitor_id, page_url);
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

      const conv = await getOrCreateConversation(visitor_id, page_url);

      const { count } = await db
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", conv.id)
        .eq("role", "visitor")
        .gte("created_at", new Date(Date.now() - 60000).toISOString());
      if ((count ?? 0) >= MAX_MSGS_PER_MINUTE) return json({ error: "Too many messages. Please wait a minute." }, 429);

      const visitorMsg = await addMessage(conv.id, "visitor", text);
      const lead = await getLead(conv);

      if (conv.status === "bot") {
        try {
          const k = await loadKnowledge();
          const result = botTurn(text, conv.bot_state ?? {}, lead, k);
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
          await saveLead(conv, lead, patch);
          await db
            .from("conversations")
            .update({ bot_state: result.state, ...(result.handoff ? { status: "human" } : {}) })
            .eq("id", conv.id);
          if (result.handoff) conv.status = "human";
          for (const r of result.replies) await addBotReply(conv.id, r);
        } catch (e) {
          console.error(e);
          await db.from("conversations").update({ status: "human" }).eq("id", conv.id);
          conv.status = "human";
          await addMessage(conv.id, "bot", "Thanks! A member of our team will reply here shortly.");
        }
      } else {
        // a human is handling this chat: still save any phone/email the visitor types
        const c = extractContact(text);
        const patch: Record<string, unknown> = {};
        if (c.phone && !lead?.phone) patch.phone = c.phone;
        if (c.email && !lead?.email) patch.email = c.email;
        await saveLead(conv, lead, patch);
      }

      return json({
        status: conv.status,
        messages: await listMessages(conv.id, new Date(new Date(visitorMsg.created_at).getTime() - 1).toISOString()),
      });
    }

    // Page view from a marketing page (for the Insights funnel and A/B test); one per visitor per page per 30 min
    if (action === "view") {
      const path = typeof body?.path === "string" ? body.path.slice(0, 100) : "";
      if (!/^\/[\w\-\/]*$/.test(path)) return json({ error: "invalid path" }, 400);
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

      const conv = await getOrCreateConversation(visitor_id, page_url);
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
  } catch (e) {
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
