// PlinkMind Sales — email sending (Brevo) and call reminders
//
// Deploy:  supabase functions deploy notify --no-verify-jwt
// Secrets: BREVO_API_KEY, CRON_SECRET, SITE_URL (your Vercel address, used in alert links)
//
// Actions (POST JSON):
//   { action: "send_opportunity_email", opportunity_id, to, subject, body }  → logged-in user
//   { action: "test_email" }                                                → logged-in user; emails the alert addresses
//   { action: "reminders" }                                                 → cron; calls starting in ≤ 30 min
//   { action: "daily" }   → cron 9:15 am: leads waiting, next steps due, tenders closing soon, AI lead scores
//   { action: "weekly" }  → cron Monday 9 am (or "Send report now"): weekly report email + CSV backup of leads

import { createClient } from "npm:@supabase/supabase-js@2";
import { ADMIN_ONLY, isCronRequest, type TeamUser, teamUser, withCors } from "./security.ts";
import { runAsOrg, runForOrgs, tenantClient } from "./tenant.ts";
import { runAgentTask, type TaskHandler } from "./tasks.ts";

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
async function brevo(to: string[], subject: string, text: string, s: Record<string, unknown>, attachment?: { name: string; content: string }[]) {
  if (!BREVO_API_KEY) throw new Error("Email is not set up: add the BREVO_API_KEY secret in Supabase.");
  const senderEmail = String(s.sender_email ?? "");
  if (!EMAIL_RE.test(senderEmail)) throw new Error("Set a sender email (verified in Brevo) in Bot knowledge → Email & alerts.");
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: String(s.sender_name || "Sales team"), email: senderEmail },
      to: to.map((email) => ({ email })),
      replyTo: { email: senderEmail },
      subject,
      textContent: text,
      ...(attachment?.length ? { attachment } : {}),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Brevo: ${data?.message ?? res.status}`);
  return String(data?.messageId ?? "");
}

// ───────────── Team: invite a new member (admin) ─────────────
// Supabase emails them a link to set a password. They join the inviter's
// organisation with the role chosen here.
// How: the invitation is saved first; creating the login (next line) fires the
// database's new-login trigger, which finds the invitation and adds the person
// to this organisation instead of starting a new one for them.
// deno-lint-ignore no-explicit-any
async function inviteMember(body: any, by: TeamUser): Promise<{ ok: true; email: string } | { error: string }> {
  const email = String(body.email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter a valid email address." };
  const role = body.role === "admin" ? "admin" : "rep";
  const name = String(body.name ?? "").trim().slice(0, 80) || null;

  const { data: already } = await plain.from("team_members").select("org_id").eq("email", email).maybeSingle();
  if (already) {
    return { error: already.org_id === by.org_id ? "That email already has a login — change their role in the list." : "That email already has an account with another organisation, so it can't be invited here." };
  }
  await plain.from("org_invites").delete().eq("email", email).lt("created_at", new Date(Date.now() - 15 * 60000).toISOString());
  const { error: e1 } = await plain.from("org_invites").insert({ email, org_id: by.org_id, role, name, invited_by: by.email });
  if (e1) return { error: /duplicate/i.test(e1.message) ? "That email was invited a moment ago. Wait a few minutes and try again." : `Could not save the invitation: ${e1.message}. Run 022_organizations.sql.` };

  const { data, error } = await plain.auth.admin.inviteUserByEmail(email, SITE_URL ? { redirectTo: SITE_URL } : undefined);
  await plain.from("org_invites").delete().eq("email", email); // used (or failed): never left lying around
  if (error) {
    return { error: /already|registered|exists/i.test(error.message) ? "That email already has a login." : error.message };
  }
  const uid = data?.user?.id;
  if (uid) {
    const { data: joined, error: e2 } = await plain.from("team_members").update({ role, name, active: true })
      .eq("user_id", uid).eq("org_id", by.org_id).select("user_id");
    if (e2 || !joined?.length) return { error: `Invited, but they were not added to your team${e2 ? `: ${e2.message}` : ""}. Check that 022_organizations.sql was run.` };
  }
  return { ok: true, email };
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
  const row = { to_email: to, subject, kind: "opportunity", step: "manual", opportunity_id: opp.id, sent_by: sentBy, provider_id: providerId };
  const { error: logErr } = await db.from("email_log").insert(row);
  if (logErr && /step/i.test(logErr.message)) { const { step: _s, ...rest } = row; await db.from("email_log").insert(rest); }

  // the opportunity becomes a lead in the pipeline (or updates the one already linked)
  let leadId = opp.lead_id;
  const note = `Opportunity: ${opp.title}\n${opp.url}\nEmailed ${to} on ${fmtIST(new Date(Date.now()).toISOString())}`;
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
  await db.from("opportunities").update({ status: "contacted", sent_at: new Date(Date.now()).toISOString(), contact_email: to, lead_id: leadId }).eq("id", opp.id);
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

// ───────────── Daily check (cron, 9:15 am India time) ─────────────
const IST = 330 * 60000;
const istEndOfToday = () => {
  const d = new Date(Date.now() + IST);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59) - IST).toISOString();
};
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });

async function daily() {
  const s = await getSettings();
  const to = alertList(s);
  const now = Date.now();
  const sections: string[] = [];
  const out: Record<string, number> = {};

  // 1. leads nobody touched for X days
  const staleDays = Math.max(1, Number(s.stale_days ?? 5));
  const { data: stale } = await db.from("leads").select("id, name, organization, stage, phone, email, updated_at, stale_alerted_at")
    .in("stage", ["new", "qualified", "demo_booked", "proposal"]).lt("updated_at", new Date(now - staleDays * 86400000).toISOString())
    .order("updated_at").limit(50);
  const staleNew = (stale ?? []).filter((l) => !l.stale_alerted_at || new Date(l.stale_alerted_at) < new Date(l.updated_at) || now - new Date(l.stale_alerted_at).getTime() > 7 * 86400000);
  if (staleNew.length) {
    sections.push(`⏳ Leads waiting ${staleDays}+ days:\n` + staleNew.slice(0, 15).map((l) =>
      `• ${l.name || l.organization || "Lead"} (${l.stage.replace("_", " ")}) — last update ${fmtDay(l.updated_at)}${l.phone ? ` · ${l.phone}` : ""}`).join("\n"));
    await db.from("leads").update({ stale_alerted_at: new Date(Date.now()).toISOString() }).in("id", staleNew.map((l) => l.id));
    await db.from("alerts").insert({ kind: "info", title: `${staleNew.length} ${staleNew.length === 1 ? "lead is" : "leads are"} waiting for a follow-up`, body: staleNew.slice(0, 5).map((l) => l.name || l.organization || "Lead").join(", "), link: "/leads" });
  }
  out.stale = staleNew.length;

  // 2. next steps due today
  const { data: due } = await db.from("leads").select("id, name, organization, next_step, next_step_at, phone")
    .lte("next_step_at", istEndOfToday()).eq("next_step_alerted", false).not("next_step", "is", null).limit(50);
  if (due?.length) {
    sections.push("✅ Next steps due today:\n" + due.map((l) => `• ${l.name || l.organization || "Lead"}: ${l.next_step}${l.phone ? ` · ${l.phone}` : ""}`).join("\n"));
    await db.from("leads").update({ next_step_alerted: true }).in("id", due.map((l) => l.id));
    await db.from("alerts").insert({ kind: "info", title: `${due.length} next ${due.length === 1 ? "step" : "steps"} due today`, body: due.slice(0, 5).map((l) => `${l.name || l.organization}: ${l.next_step}`).join("\n"), link: "/leads" });
  }
  out.next_steps = due?.length ?? 0;

  // 3. good tenders closing within 3 days
  const { data: closing } = await db.from("opportunities").select("id, title, deadline, match_score, url")
    .in("status", ["new", "contacted"]).gte("match_score", 50).eq("deadline_alerted", false)
    .gte("deadline", new Date(now).toISOString()).lte("deadline", new Date(now + 3 * 86400000).toISOString()).order("deadline").limit(30);
  if (closing?.length) {
    sections.push("📅 Opportunities closing within 3 days:\n" + closing.map((o) => `• ${o.title.slice(0, 90)} — closes ${fmtDay(o.deadline)} (${o.match_score}% match)\n  ${o.url}`).join("\n"));
    await db.from("opportunities").update({ deadline_alerted: true }).in("id", closing.map((o) => o.id));
    await db.from("alerts").insert({ kind: "info", title: `${closing.length} matching ${closing.length === 1 ? "opportunity closes" : "opportunities close"} within 3 days`, body: closing.slice(0, 3).map((o) => o.title.slice(0, 80)).join("\n"), link: "/opportunities" });
  }
  out.closing = closing?.length ?? 0;

  if (sections.length && to.length && BREVO_API_KEY) {
    try {
      await brevo(to, `PlinkMind daily: ${[out.next_steps && `${out.next_steps} next steps`, out.stale && `${out.stale} leads waiting`, out.closing && `${out.closing} closing soon`].filter(Boolean).join(", ")}`,
        `Good morning! Here is today's sales to-do list.\n\n${sections.join("\n\n")}${SITE_URL ? `\n\nOpen the app: ${SITE_URL}` : ""}`, s);
    } catch (e) { console.error("daily email", e); }
  }

  // 4. refresh AI lead temperature (hot / warm / cold)
  try {
    const url = `${Deno.env.get("SUPABASE_URL")}/functions/v1/autopilot`;
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-cron-secret": CRON_SECRET }, body: JSON.stringify({ action: "score_leads" }) });
    out.scored = (await r.json().catch(() => ({})))?.scored ?? 0;
  } catch { out.scored = 0; }
  return out;
}

// ───────────── Weekly report + backup (cron, Monday 9:00 am) ─────────────
// base64 in chunks (a big file at once would overflow the stack)
function toBase64(bytes: Uint8Array) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

async function weekly(force = false) {
  const s = await getSettings();
  if (s.weekly_report === false && !force) return { off: true };
  const to = alertList(s);
  if (!to.length) return { error: "Add alert emails in Bot knowledge first." };
  const since = new Date(Date.now() - 7 * 86400000).toISOString();
  const count = async (table: string, f: (q: any) => any) => {
    const { count } = await f(db.from(table).select("id", { count: "exact", head: true }));
    return count ?? 0;
  };
  const found = await count("opportunities", (q) => q.gte("created_at", since).neq("status", "deleted"));
  const botEmails = await count("email_log", (q) => q.eq("kind", "autopilot").gte("created_at", since));
  const opened = await count("email_log", (q) => q.eq("kind", "autopilot").gte("created_at", since).not("opened_at", "is", null));
  const youEmails = await count("email_log", (q) => q.eq("kind", "opportunity").gte("created_at", since));
  const replies = await count("messages", (q) => q.eq("role", "visitor").gte("created_at", since));
  const newLeads = await count("leads", (q) => q.gte("created_at", since));
  const calls = await count("calls", (q) => q.gte("created_at", since));
  const { data: wonRows } = await db.from("leads").select("deal_value").eq("stage", "won").gte("updated_at", since);
  const wonValue = (wonRows ?? []).reduce((a, l) => a + Number(l.deal_value || 0), 0);
  const { data: hot } = await db.from("leads").select("name, organization, next_step, phone").eq("temperature", "hot").not("stage", "in", "(won,lost)").limit(8);
  const { data: board } = await db.rpc("source_scoreboard", { since: new Date(Date.now() - 30 * 86400000).toISOString() });

  const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
  const text = [
    `PlinkMind weekly sales report — week ending ${fmtDay(new Date(Date.now()).toISOString())}`,
    "",
    `🔎 Opportunities found: ${found}`,
    `🤖 Bot emails sent: ${botEmails}${botEmails ? ` (opened: ${opened}, ${Math.round((opened / botEmails) * 100)}%)` : ""}`,
    `✉️ Emails you sent: ${youEmails}`,
    `💬 Client messages / replies: ${replies}`,
    `🎯 New leads: ${newLeads}`,
    `📞 Calls booked: ${calls}`,
    `🏆 Won: ${wonRows?.length ?? 0}${wonValue ? ` (${inr(wonValue)})` : ""}`,
    "",
    hot?.length ? `🔥 Hot leads to call this week:\n${hot.map((l) => `• ${l.name || l.organization || "Lead"}${l.phone ? ` · ${l.phone}` : ""}${l.next_step ? ` — ${l.next_step}` : ""}`).join("\n")}` : "🔥 No hot leads right now.",
    "",
    board?.length ? `📊 Best sources (last 30 days):\n${(board as any[]).slice(0, 6).map((b) => `• ${b.source}: ${b.found} found, ${b.leads} leads, ${b.won} won`).join("\n")}` : "",
    "",
    "A backup of all your leads is attached (open it in Excel or Google Sheets).",
    SITE_URL ? `Open the app: ${SITE_URL}/insights` : "",
  ].filter((x) => x !== null).join("\n");

  // backup: every lead as a CSV file
  const cols = ["name", "phone", "email", "organization", "city", "interest", "stage", "temperature", "deal_value", "score", "source", "next_step", "requirement", "notes", "created_at", "updated_at"];
  const { data: all } = await db.from("leads").select(cols.join(", ")).order("created_at", { ascending: false }).limit(5000);
  const csv = [cols.join(","), ...((all ?? []) as any[]).map((l) => cols.map((c) => csvCell(l[c])).join(","))].join("\n");
  const attachment = [{ name: `plinkmind-leads-${new Date(Date.now()).toISOString().slice(0, 10)}.csv`, content: toBase64(new TextEncoder().encode(csv)) }];

  await brevo(to, `📊 PlinkMind weekly report: ${newLeads} new leads, ${calls} calls booked`, text, s, attachment);
  await db.from("alerts").insert({ kind: "info", title: "Weekly report emailed", body: `${newLeads} new leads, ${calls} calls, ${wonRows?.length ?? 0} won this week.`, link: "/insights" });
  return { ok: true, sent_to: to, leads_in_backup: all?.length ?? 0 };
}

// ───────────── agent tasks (sent by the orchestrator) ─────────────
const TASKS: Record<string, TaskHandler> = {
  // Meeting Scheduler: reminds the team 30 minutes before each booked call
  reminders: async () => {
    const r = await reminders();
    return { summary: r.reminded ? `Sent ${r.reminded} call reminder${r.reminded === 1 ? "" : "s"}` : null, reminded: r.reminded };
  },
};

Deno.serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const body = await req.json().catch(() => ({}));

    if (isCronRequest(req, CRON_SECRET)) {
      if (body?.action === "task") {
        const r = await runAgentTask(plain, body, TASKS);
        return json(r.body, r.status);
      }
      // a schedule call without an organisation = every organisation, one after the other
      if (body?.action === "daily") return json(await runForOrgs(plain, body.org_id, () => daily()));
      if (body?.action === "weekly") return json(await runForOrgs(plain, body.org_id, () => weekly(false)));
      if (body?.action === "reminders") return json(await runForOrgs(plain, body.org_id, () => reminders()));
      return json({ error: "unknown action" }, 400);
    }

    const member = await teamUser(db, req);
    if (!member) return json({ error: "not allowed" }, 401);
    return await runAsOrg(member.org_id, () => handle(body, member));
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : "server error" }, 500);
  }
}));

// everything a signed-in team member can ask for, inside their organisation
// deno-lint-ignore no-explicit-any
async function handle(body: any, member: TeamUser): Promise<Response> {
  const user = member.email;
  if (body?.action === "daily") return json(await daily());
  if (body?.action === "weekly") return json(await weekly(true));
  if (body?.action === "reminders") return json(await reminders());

  if (body?.action === "invite_member") {
    if (member.role !== "admin") return json({ error: ADMIN_ONLY }, 403);
    const r = await inviteMember(body, member);
    return json(r, "error" in r ? 400 : 200);
  }

  if (body?.action === "send_opportunity_email") {
    const r = await sendOpportunityEmail(body, user);
    return json(r, "error" in r ? 400 : 200);
  }
  if (body?.action === "test_email") {
    const s = await getSettings();
    const to = alertList(s);
    if (!to.length) return json({ error: "Add alert emails in Bot knowledge → Email & alerts first." }, 400);
    await brevo(to, "Test alert", "Email alerts are working. You will get an email when a call is booked and 30 minutes before each call.", s);
    return json({ ok: true, sent_to: to });
  }
  return json({ error: "unknown action" }, 400);
}
