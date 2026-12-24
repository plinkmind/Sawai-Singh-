// PlinkMind Sales — email sending (Brevo) and call reminders
//
// Deploy:  supabase functions deploy notify --no-verify-jwt   (files: index.ts, briefing.ts, health.ts, security.ts, tenant.ts, tasks.ts)
// Secrets: BREVO_API_KEY (or each client's own key, email.ts), CRON_SECRET, SITE_URL (your Vercel address, used in alert links)
//
// Actions (POST JSON):
//   { action: "send_opportunity_email", opportunity_id, to, subject, body }  → logged-in user
//   { action: "test_email" }                                                → logged-in user; emails the alert addresses
//   { action: "reminders" }                                                 → cron; calls starting in ≤ 30 min
//   { action: "daily" }   → cron 9:15 am: leads waiting, next steps due, tenders closing soon, AI lead scores
//   { action: "brief_now" }  → admin: send the daily summary now (WhatsApp + email)
//   { action: "health_now" } → admin: run the Health Monitor now
//   agent tasks: reminders (Meeting Scheduler), manage (Sales Manager), daily_brief (Assistant), health_check (Health Monitor)
//   { action: "weekly" }  → cron Monday 9 am (or "Send report now"): weekly report email + CSV backup of leads

import { createClient } from "npm:@supabase/supabase-js@2";
import { ADMIN_ONLY, isCronRequest, type TeamUser, teamUser, withCors } from "./security.ts";
import { createCompany, isOwner, listCompanies, OWNER_ONLY, resetCompanyPassword, setCompanyActive, setCompanyPlan } from "./owner.ts";
import { listFeedback, sendFeedback, updateFeedback } from "./feedback.ts";
import { requireOrgId, runAsOrg, runForOrgs, tenantClient } from "./tenant.ts";
import { emailKey } from "./email.ts";
import { runAgentTask, type TaskHandler } from "./tasks.ts";
import { agentBoard, chatFunnel, type ChatRow, type Finding, healthCheck, healthScore, type Snapshot, type TaskRow } from "./health.ts";
import { briefDue, briefText, type DayStats, funnelItems, funnelLine, funnelOf, istClock, managerItems, oneLine, type PipelineData, scoreAdvice, sourceVerdicts, waNumber } from "./briefing.ts";

const DAY = 86400000;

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
// the Brevo key for this organisation: its own, or the server's (email.ts)
const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";
const SITE_URL = (Deno.env.get("SITE_URL") ?? "").replace(/\/$/, "");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const fmtIST = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

async function getSettings() {
  const { data } = await db.from("bot_settings").select("*").eq("id", 1).maybeSingle();
  return data ?? {};
}

// The settings plus what the company gets from the owner: the shared AI and the shared reply domain (037)
async function settingsWithShared() {
  const [s, { data: setup }] = await Promise.all([getSettings(), plain.rpc("org_setup", { p_org: requireOrgId() })]);
  return { ...s, ai_shared: setup?.ai === "shared", replies_shared: setup?.replies === "shared" };
}

const alertList = (s: Record<string, unknown>) =>
  String(s.alert_emails ?? "").split(/[,;\s]+/).map((e) => e.trim()).filter((e) => EMAIL_RE.test(e));

// Sends one email through Brevo's transactional API
async function brevo(to: string[], subject: string, text: string, s: Record<string, unknown>, attachment?: { name: string; content: string }[]) {
  if (!(await emailKey(db))) throw new Error("Email is not set up: add a Brevo API key (Settings → Bot knowledge → Email) or the BREVO_API_KEY secret in Supabase.");
  const senderEmail = String(s.sender_email ?? "");
  if (!EMAIL_RE.test(senderEmail)) throw new Error("Set a sender email (verified in Brevo) in Bot knowledge → Email & alerts.");
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": (await emailKey(db)), "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: String(s.sender_name || "Sales team"), email: senderEmail },
      to: to.map((email) => ({ email })),
      replyTo: { email: EMAIL_RE.test(String(s.reply_to ?? "")) ? String(s.reply_to) : senderEmail },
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
    if (to.length && (await emailKey(db))) {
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

  if (sections.length && to.length && (await emailKey(db))) {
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

// ───────────── Sales Manager: reviews the pipeline and the other agents ─────────────
const iso = (ms: number) => new Date(ms).toISOString();

async function manage() {
  const s = await getSettings();
  const now = Date.now();
  const oppCols = "id, title, org_name, status, match_score, deadline, created_at, source_id, lead_id";
  // deno-lint-ignore no-explicit-any
  let opps: any = await db.from("opportunities").select(`${oppCols}, contact_status`).gte("created_at", iso(now - 30 * DAY)).limit(5000);
  if (opps.error) opps = await db.from("opportunities").select(oppCols).gte("created_at", iso(now - 30 * DAY)).limit(5000); // before 025
  const [leads, calls, convs, agents, sources, team] = await Promise.all([
    db.from("leads").select("id, name, organization, stage, temperature, assigned_to, updated_at").not("stage", "in", '("won","lost")').limit(2000),
    db.from("calls").select("id, name, organization, status, scheduled_at, meet_url").in("status", ["requested", "scheduled"]).limit(500),
    db.from("conversations").select("id, unread, status, last_message_at").eq("unread", true).neq("status", "closed").limit(500),
    db.from("agents").select("kind, status, last_error, waiting_for"),
    db.from("opportunity_sources").select("id, name, active, auto, last_error").limit(1000),
    plain.from("team_members").select("user_id", { count: "exact", head: true }).eq("org_id", requireOrgId()),
  ]);
  const data: PipelineData = {
    leads: leads.data ?? [], opportunities: opps.data ?? [], calls: calls.data ?? [], conversations: convs.data ?? [],
    // the Manager doesn't report on itself or on the Assistant's "add your number" note
    agents: (agents.data ?? []).filter((a) => !["sales_manager", "assistant"].includes(a.kind)),
    sources: sources.data ?? [], rolesOn: (team.count ?? 1) > 1,
  };
  // the conversion funnel: what stops opportunities becoming clients who want to talk
  const [funOpps, became, meetings] = await Promise.all([
    db.from("opportunities").select("status, bot_stage, match_score, contact_email, auto_contact, sent_at").gte("created_at", iso(now - 30 * DAY)).limit(10000),
    // "Became a lead" = a client replied that they are interested (not tenders or phone-only leads)
    db.from("lead_events").select("lead_id").eq("kind", "lead").eq("text", "Became a lead").gte("created_at", iso(now - DAY)).limit(50),
    db.from("calls").select("id", { count: "exact", head: true }).gte("created_at", iso(now - 30 * DAY)),
  ]);
  // deno-lint-ignore no-explicit-any
  const ids = [...new Set(((became.data ?? []) as any[]).map((e) => e.lead_id).filter(Boolean))];
  const { data: convertedLeads } = ids.length
    ? await db.from("leads").select("name, organization, phone, email, stage").in("id", ids).neq("stage", "lost")
    : { data: [] };
  const funnelData = { opportunities: funOpps.data ?? [], converted: convertedLeads ?? [], meetings: meetings.error ? 0 : meetings.count ?? 0, settings: await settingsWithShared() };
  const funnel = funnelOf(funnelData);
  const items = [...funnelItems(funnelData), ...managerItems(data, now)];

  // learning from results
  const verdict = sourceVerdicts(data.sources, data.opportunities);
  for (const p of verdict.pause) {
    await db.from("opportunity_sources").update({
      active: false, manager_note: `Paused by the Sales Manager on ${istClock(now).date}: ${p.rejected} results in 30 days, none accepted. Turn it on again any time.`,
    }).eq("id", p.id);
  }
  const advice = scoreAdvice(data.opportunities, Number(s.finder_min_score ?? 55));

  // tell the team only about urgent things that were not on the previous list
  const { data: prev } = await db.from("agent_reports").select("items").eq("agent", "sales_manager").order("created_at", { ascending: false }).limit(1).maybeSingle();
  // deno-lint-ignore no-explicit-any
  const before = new Set(((prev?.items ?? []) as any[]).map((i) => i.kind));
  const fresh = items.filter((i) => i.level === "high" && !before.has(i.kind));
  const urgent = items.filter((i) => i.level === "high").length;
  await db.from("agent_reports").insert({
    agent: "sales_manager",
    title: items.length ? `${items.length} ${items.length === 1 ? "thing needs" : "things need"} attention${urgent ? ` (${urgent} urgent)` : ""}` : "Nothing needs you right now",
    items, data: { advice, paused: verdict.pause, flagged: verdict.flag, funnel, funnel_line: funnelLine(funnel) },
  });
  await db.from("agent_reports").delete().lt("created_at", iso(now - 45 * DAY));
  if (fresh.length) {
    await db.from("alerts").insert({
      kind: "info", title: `Sales Manager: ${fresh[0].title}${fresh.length > 1 ? ` (+${fresh.length - 1} more)` : ""}`,
      body: fresh.slice(0, 3).map((i) => i.detail).filter(Boolean).join("\n").slice(0, 500), link: fresh[0].link,
    });
  }
  return { items, urgent, paused: verdict.pause.length, flagged: verdict.flag.length, advice, funnel };
}

// ───────────── Assistant: one summary a day, on WhatsApp and email ─────────────
const istTime = (isoTime: string) => new Date(isoTime).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });

async function dayStats(now: number): Promise<DayStats> {
  const today = istClock(now).date;
  const start = new Date(`${today}T00:00:00+05:30`).getTime();
  const from = iso(start);
  const endToday = iso(start + DAY);
  const endTomorrow = iso(start + 2 * DAY);
  const count = (r: { count: number | null; error: unknown }) => (r.error ? 0 : r.count ?? 0);
  const [found, contacts, emails, newLeads, hot, booked, won, waiting, meetings] = await Promise.all([
    db.from("opportunities").select("title, org_name, match_score").gte("created_at", from).not("status", "in", '("deleted","dismissed")').order("match_score", { ascending: false }).limit(500),
    db.from("opportunities").select("id", { count: "exact", head: true }).gte("enriched_at", from).eq("contact_status", "found"),
    db.from("email_log").select("id", { count: "exact", head: true }).gte("created_at", from).in("kind", ["autopilot", "opportunity"]),
    db.from("leads").select("id", { count: "exact", head: true }).gte("created_at", from),
    db.from("leads").select("id", { count: "exact", head: true }).eq("temperature", "hot").not("stage", "in", '("won","lost")'),
    db.from("calls").select("id", { count: "exact", head: true }).gte("created_at", from).in("status", ["scheduled", "done"]),
    db.from("leads").select("id", { count: "exact", head: true }).eq("stage", "won").gte("updated_at", from),
    db.from("conversations").select("id", { count: "exact", head: true }).eq("unread", true).neq("status", "closed"),
    db.from("calls").select("name, organization, scheduled_at").eq("status", "scheduled").gte("scheduled_at", iso(now)).lt("scheduled_at", endTomorrow).order("scheduled_at").limit(30),
  ]);
  // deno-lint-ignore no-explicit-any
  const row = (c: any) => ({ when: istTime(c.scheduled_at), who: String(c.organization || c.name || "Prospect").slice(0, 60) });
  const list = meetings.data ?? [];
  return {
    opportunities: found.data?.length ?? 0,
    best: (found.data ?? []).filter((o) => Number(o.match_score) >= 50).slice(0, 3).map((o) => `${o.org_name ? `${o.org_name}: ` : ""}${o.title}`),
    contacts: count(contacts), emails: count(emails), leads: count(newLeads), hot: count(hot), booked: count(booked), won: count(won), waiting: count(waiting),
    today: list.filter((c) => c.scheduled_at < endToday).map(row),
    tomorrow: list.filter((c) => c.scheduled_at >= endToday).map(row),
  };
}

// Sends on WhatsApp. Returns "sent", or the plain reason it could not be sent.
async function sendBriefOnWhatsApp(s: Record<string, unknown>, text: string, now: number): Promise<string> {
  const to = waNumber(s.brief_whatsapp_to);
  if (!to) return "Add your WhatsApp number (with country code) to get the summary there.";
  const { data: tok } = await db.from("app_secrets").select("secret").eq("name", "wa_token").maybeSingle();
  const phoneId = String(s.wa_phone_number_id ?? "").trim();
  if (!tok?.secret || !phoneId) return "WhatsApp is not connected yet (Settings → Bot knowledge → Channels).";
  const template = String(s.brief_template ?? "").trim();
  // deno-lint-ignore no-explicit-any
  let payload: any;
  if (template) {
    payload = { type: "template", template: { name: template, language: { code: String(s.brief_template_lang || "en") }, components: [{ type: "body", parameters: [{ type: "text", text: oneLine(text) }] }] } };
  } else {
    // Without a template WhatsApp only delivers inside 24 hours of your last message to the business number.
    const { data: chat } = await db.from("conversations").select("last_message_at").eq("channel", "whatsapp").eq("external_id", to).order("last_message_at", { ascending: false }).limit(1).maybeSingle();
    if (!chat?.last_message_at || now - new Date(chat.last_message_at).getTime() > 23.5 * 3600000) {
      return "WhatsApp did not allow today's message: without an approved template it only delivers within 24 hours of your last message to your business number. Send “hi” to that number, or add a template name.";
    }
    payload = { type: "text", text: { body: text, preview_url: false } };
  }
  const res = await fetch(`https://graph.facebook.com/${String(s.meta_api_version || "v25.0")}/${phoneId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${tok.secret}` },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, ...payload }),
    signal: AbortSignal.timeout(20000),
  });
  if (res.ok) return "sent";
  const j = await res.json().catch(() => ({}));
  const e = j?.error ?? {};
  if (e.code === 190) return "WhatsApp refused the access token (expired or wrong). Paste a new one in Settings → Bot knowledge → Channels.";
  if (e.code === 132001 || e.code === 132000) return `WhatsApp does not know the template “${template}” in language “${s.brief_template_lang || "en"}”, or its body does not have exactly one {{1}}.`;
  return `WhatsApp answered: ${String(e.message ?? res.status).slice(0, 200)}`;
}

// force = "Send now": ignores the on/off switch and the time, and does not count as today's summary
async function dailyBrief(force = false) {
  const s = await getSettings();
  const now = Date.now();
  if (!force) {
    if (!s.brief_on) return { skipped: "off" as const };
    if (!briefDue(now, String(s.brief_time ?? "18:30"), s.brief_last_sent ? String(s.brief_last_sent) : null)) return { skipped: "not_time" as const };
  }
  const stats = await dayStats(now);
  const { data: report } = await db.from("agent_reports").select("items, created_at").eq("agent", "sales_manager").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const actions = report && now - new Date(report.created_at).getTime() < 12 * 3600000 ? (report.items ?? []) : [];
  const dayLabel = new Date(now).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "short" });
  const text = briefText(String(s.company_name ?? ""), dayLabel, stats, actions);

  const whatsapp = await sendBriefOnWhatsApp(s, text, now).catch((e) => `WhatsApp could not be reached: ${String(e?.message ?? e).slice(0, 150)}`);
  let emailed = false;
  const to = alertList(s);
  if (s.brief_email !== false && to.length && (await emailKey(db))) {
    try { await brevo(to, `Daily summary — ${dayLabel}`, `${text.replace(/\*/g, "")}${SITE_URL ? `\n\nOpen the app: ${SITE_URL}` : ""}`, s); emailed = true; } catch (e) { console.error("brief email", e); }
  }
  await db.from("agent_reports").insert({ agent: "assistant", title: `Daily summary — ${dayLabel}`, body: text, data: { stats, whatsapp, emailed, forced: force } });
  if (!force) await db.from("bot_settings").update({ brief_last_sent: istClock(now).date }).eq("id", 1);
  return { sent: true as const, whatsapp, emailed, text };
}

// ───────────── Health Monitor: checks the app and fixes what is safe to fix ─────────────
async function healthSnapshot(now: number): Promise<Snapshot> {
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const [org, s, offerings, agents, stuck, finished, website, humans, chatErr, calls, expired, leads] = await Promise.all([
    plain.from("organizations").select("agents_state").eq("id", requireOrgId()).maybeSingle(),
    settingsWithShared(),
    db.from("offerings").select("id", { count: "exact", head: true }).eq("active", true),
    db.from("agents").select("kind, status, last_error, last_error_at, last_activity_at, paused, every_minutes, waiting_for"),
    db.from("agent_tasks").select("id", { count: "exact", head: true }).eq("status", "running").lt("locked_at", ago(20 * 60000)),
    db.from("agent_tasks").select("finished_at").in("status", ["done", "failed"]).not("finished_at", "is", null).order("finished_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("websites").select("status, last_crawled_at, created_at, last_error").maybeSingle(),
    db.from("conversations").select("id, last_message_at").eq("status", "human").order("last_message_at", { ascending: false }).limit(200),
    db.from("agent_activity").select("message, created_at").eq("agent", "sales_rep").eq("level", "error").like("message", "Chatbot error%").gte("created_at", ago(DAY)).order("created_at", { ascending: false }).limit(50),
    db.from("calls").select("status, scheduled_at, created_at, name, organization").in("status", ["scheduled", "requested"]).limit(500),
    db.from("opportunities").select("id", { count: "exact", head: true }).eq("status", "new").lt("deadline", ago(DAY)),
    db.from("leads").select("email, phone").not("stage", "in", '("won","lost")').limit(5000),
  ]);
  // deno-lint-ignore no-explicit-any
  let sources: any = await db.from("opportunity_sources").select("id, name, active, auto, last_error, empty_runs").limit(2000);
  if (sources.error) sources = await db.from("opportunity_sources").select("id, name, active, auto, last_error").limit(2000); // before 025
  // how many team replies each "human" chat has had
  const ids = (humans.data ?? []).map((c) => c.id);
  const { data: staff } = ids.length ? await db.from("messages").select("conversation_id").eq("role", "agent").in("conversation_id", ids).limit(5000) : { data: [] };
  const replies = new Map<string, number>();
  for (const m of staff ?? []) replies.set(m.conversation_id, (replies.get(m.conversation_id) ?? 0) + 1);
  // leads that share an email or a phone number with another open lead
  const seen = new Map<string, number>();
  const keyOf = (l: { email?: string | null; phone?: string | null }) =>
    [l.email ? `e:${String(l.email).toLowerCase()}` : null, l.phone ? `p:${String(l.phone).replace(/\D/g, "").slice(-10)}` : null].filter(Boolean) as string[];
  for (const l of leads.data ?? []) for (const k of keyOf(l)) seen.set(k, (seen.get(k) ?? 0) + 1);
  const duplicateLeads = (leads.data ?? []).filter((l) => keyOf(l).some((k) => (seen.get(k) ?? 0) > 1)).length;
  const extra = await healthExtras(now, Number(s.autopilot_min_score ?? 50));
  return {
    ...extra,
    now, orgState: org.data?.agents_state ?? "stopped", setupDone: !!s.setup_done, settings: s, brevoReady: !!(await emailKey(db)),
    offerings: offerings.count ?? 0, agents: agents.data ?? [], stuckTasks: stuck.count ?? 0, lastFinished: finished.data?.finished_at ?? null,
    website: website.data ?? null, sources: sources.data ?? [],
    humanChats: (humans.data ?? []).map((c) => ({ ...c, agent_replies: replies.get(c.id) ?? 0 })),
    chatErrors: { count: chatErr.data?.length ?? 0, last: chatErr.data?.[0]?.message ?? null },
    calls: calls.data ?? [], expiredOpps: expired.count ?? 0, duplicateLeads,
  };
}

// How the chatbot converted this week, and what every agent did in the last 3 days
async function healthExtras(now: number, minScore: number) {
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const [convs, aiErr, tasks, opps3d, waiting] = await Promise.all([
    db.from("conversations").select("id, channel, status, lead_id, bot_state, last_message_at").is("opportunity_id", null)
      .gte("created_at", ago(7 * DAY)).order("created_at", { ascending: false }).limit(1000),
    db.from("agent_activity").select("message, created_at").eq("agent", "sales_rep").eq("level", "warn").like("message", "Chatbot AI failed%")
      .gte("created_at", ago(DAY)).order("created_at", { ascending: false }).limit(50),
    db.from("agent_tasks").select("agent, status, created_at, finished_at, error").gte("created_at", ago(3 * DAY)).order("created_at").limit(5000),
    db.from("opportunities").select("id", { count: "exact", head: true }).gte("created_at", ago(3 * DAY)),
    db.from("opportunities").select("id", { count: "exact", head: true }).eq("status", "new").is("bot_stage", null)
      .gte("match_score", minScore).not("contact_email", "is", null).lt("created_at", ago(2 * 3600000)),
  ]);
  const list = (convs.data ?? []).filter((c) => c.channel !== "email");
  const ids = list.map((c) => c.id);
  const leadIds = [...new Set(list.map((c) => c.lead_id).filter(Boolean))];
  const visitorMsgs = new Map<string, number>();
  const booked = new Set<string>();
  const contact = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const part = ids.slice(i, i + 200);
    const [m, c] = await Promise.all([
      db.from("messages").select("conversation_id").eq("role", "visitor").in("conversation_id", part).limit(20000),
      db.from("calls").select("conversation_id").in("conversation_id", part).limit(2000),
    ]);
    for (const x of m.data ?? []) visitorMsgs.set(x.conversation_id, (visitorMsgs.get(x.conversation_id) ?? 0) + 1);
    for (const x of c.data ?? []) booked.add(x.conversation_id);
  }
  for (let i = 0; i < leadIds.length; i += 200) {
    const { data } = await db.from("leads").select("id, phone, email").in("id", leadIds.slice(i, i + 200));
    for (const l of data ?? []) if (String(l.phone ?? "").trim() || String(l.email ?? "").trim()) contact.add(l.id);
  }
  const chats: ChatRow[] = list.map((c) => {
    const b = c.bot_state ?? {};
    return {
      id: c.id, channel: c.channel, status: c.status, last_message_at: c.last_message_at,
      visitor_msgs: visitorMsgs.get(c.id) ?? 0, has_contact: !!(c.lead_id && contact.has(c.lead_id)), booked: booked.has(c.id),
      step: b.step ?? null, unknown: Number(b.unknown ?? 0), ai_turns: Number(b.ai_turns ?? 0), unanswered: Array.isArray(b.unanswered) ? b.unanswered : [],
    };
  });
  return {
    chats, tasks: (tasks.data ?? []) as TaskRow[],
    aiFailures: { count: aiErr.data?.length ?? 0, last: aiErr.data?.[0]?.message ?? null },
    newOpps3d: opps3d.count ?? 0, waitingMatches: waiting.count ?? 0,
  };
}

async function applyFix(f: Finding, now: number): Promise<void> {
  const fix = f.fix!;
  const day = istClock(now).date;
  const check = (r: { error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); };
  if (fix.kind === "recover_tasks") check(await db.rpc("recover_agent_tasks", { p_stale_minutes: 20 }));
  if (fix.kind === "resume_chats") check(await db.from("conversations").update({ status: "bot" }).in("id", fix.ids).eq("status", "human"));
  if (fix.kind === "website_timeout") check(await db.from("websites").update({ status: "error", last_error: "Reading the website took too long. Press Read again in Business profile." }).eq("status", "analysing"));
  if (fix.kind === "pause_sources") {
    check(await db.from("opportunity_sources").update({ active: false, manager_note: `Paused by the Health Monitor on ${day}: it failed 8 checks in a row. Turn it on again any time.` }).in("id", fix.ids));
  }
  if (fix.kind === "call_hours") check(await db.from("bot_settings").update({ call_hours: fix.value }).eq("id", 1));
  if (fix.kind === "alert_emails") check(await db.from("bot_settings").update({ alert_emails: fix.value }).eq("id", 1));
}

async function healthRun() {
  const now = Date.now();
  const snap = await healthSnapshot(now);
  const findings = healthCheck(snap);
  const funnel = chatFunnel(snap.chats ?? [], now);
  const board = agentBoard(snap);
  let fixed = 0;
  for (const f of findings.filter((x) => x.fix)) {
    try { await applyFix(f, now); fixed++; } catch (e) {
      f.fixed = undefined;
      f.detail = `${f.detail} (Could not fix it automatically: ${String((e as Error)?.message ?? e).slice(0, 120)})`;
      delete f.fix;
    }
  }
  const problems = findings.filter((f) => f.level === "problem" && !f.fixed).length;
  const warnings = findings.filter((f) => f.level === "warning" && !f.fixed).length;
  const score = healthScore(findings); // what was fixed keeps its "fix" and costs nothing
  // announce only what is new since the last check
  const { data: prev } = await db.from("agent_reports").select("items").eq("agent", "health_monitor").order("created_at", { ascending: false }).limit(1).maybeSingle();
  // deno-lint-ignore no-explicit-any
  const before = new Set(((prev?.items ?? []) as any[]).map((i) => i.id));
  const fresh = findings.filter((f) => !f.fixed && f.level === "problem" && !before.has(f.id));
  await db.from("agent_reports").insert({
    agent: "health_monitor",
    title: problems + warnings ? `${[problems && plural(problems, "problem", "problems"), warnings && plural(warnings, "warning", "warnings")].filter(Boolean).join(", ")}${fixed ? `; fixed ${fixed}` : ""}` : fixed ? `All good after fixing ${fixed}` : "All good",
    items: findings, data: { score, fixed, problems, warnings, funnel, agents: board },
  });
  if (fresh.length) {
    await db.from("alerts").insert({ kind: "info", title: `Health Monitor: ${fresh[0].title}${fresh.length > 1 ? ` (+${fresh.length - 1} more)` : ""}`, body: fresh[0].detail.slice(0, 500), link: "/automation/agents" });
  }
  return { findings, fixed, problems, warnings, score };
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// ───────────── agent tasks (sent by the orchestrator) ─────────────
const TASKS: Record<string, TaskHandler> = {
  // Meeting Scheduler: reminds the team 30 minutes before each booked call
  reminders: async () => {
    const r = await reminders();
    return { summary: r.reminded ? `Sent ${r.reminded} call reminder${r.reminded === 1 ? "" : "s"}` : null, reminded: r.reminded };
  },
  // Sales Manager: what needs a person today, and what the results teach
  manage: async () => {
    const r = await manage();
    const bits = [
      r.items.length ? `${r.items.length} ${r.items.length === 1 ? "thing needs" : "things need"} attention${r.urgent ? ` (${r.urgent} urgent)` : ""}` : "nothing needs you right now",
      r.paused ? `paused ${r.paused} ${r.paused === 1 ? "search" : "searches"} that only brought rejected results` : "",
      r.advice ? `suggests a minimum match of ${r.advice.to}% instead of ${r.advice.from}%` : "",
    ].filter(Boolean);
    return { summary: `Reviewed the pipeline: ${bits.join("; ")}`, attention: r.items.length, urgent: r.urgent, paused: r.paused };
  },
  // Health Monitor: checks the app and fixes what is safe to fix
  health_check: async () => {
    const r = await healthRun();
    const bits = [
      r.problems || r.warnings ? `found ${[r.problems && plural(r.problems, "problem", "problems"), r.warnings && plural(r.warnings, "warning", "warnings")].filter(Boolean).join(" and ")}` : "found nothing wrong",
      r.fixed ? `fixed ${r.fixed} by itself` : "",
    ].filter(Boolean);
    return { summary: `Checked the app: ${bits.join(", ")} (health ${r.score}/100)`, problems: r.problems, fixed: r.fixed, score: r.score };
  },
  // Assistant: the daily summary, once a day at the chosen time
  daily_brief: async () => {
    const r = await dailyBrief(false);
    if ("skipped" in r) return {}; // switched off, or not yet time: nothing to log
    const how = [r.whatsapp === "sent" ? "WhatsApp" : "", r.emailed ? "email" : ""].filter(Boolean).join(" and ");
    return {
      summary: how ? `Sent today's summary by ${how}` : "Today's summary is ready in the app (it could not be sent)",
      waiting: r.whatsapp === "sent" ? null : r.whatsapp,
      whatsapp: r.whatsapp, emailed: r.emailed,
    };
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
  // "Send now" on the Agents page: the summary as it stands, to WhatsApp and email
  // "Check now" on the Agents page: the Health Monitor runs straight away
  if (body?.action === "health_now") {
    if (member.role !== "admin") return json({ error: ADMIN_ONLY }, 403);
    const r = await healthRun();
    return json({ fixed: r.fixed, problems: r.problems, warnings: r.warnings, score: r.score });
  }
  if (body?.action === "brief_now") {
    if (member.role !== "admin") return json({ error: ADMIN_ONLY }, 403);
    const r = await dailyBrief(true);
    return json(r);
  }

  // Settings → Companies (only the owner of the app)
  if (typeof body?.action === "string" && body.action.startsWith("owner_")) {
    if (!(await isOwner(plain, member))) return json({ error: OWNER_ONLY }, 403);
    const r: any = body.action === "owner_companies" ? await listCompanies(plain)
      : body.action === "owner_create_company" ? await createCompany(plain, body)
      : body.action === "owner_set_company_active" ? await setCompanyActive(plain, body)
      : body.action === "owner_set_plan" ? await setCompanyPlan(plain, body)
      : body.action === "owner_reset_password" ? await resetCompanyPassword(plain, body)
      : body.action === "owner_feedback" ? await listFeedback(plain)
      : body.action === "owner_feedback_update" ? await updateFeedback(plain, body)
      : { error: "unknown action" };
    return json(r, "error" in r ? 400 : 200);
  }

  // the Feedback button (any user of any company) → the owner of PlinkMind Sales
  if (body?.action === "send_feedback") {
    const r = await sendFeedback(plain, member, body, (orgId, subject, text, replyTo) =>
      runAsOrg(orgId, async () => {
        const s = await getSettings();
        const to = alertList(s);
        if (!to.length) throw new Error("the owner has no alert emails");
        await brevo(to, subject, text, { ...s, reply_to: replyTo });
      }));
    return json(r, "error" in r ? 400 : 200);
  }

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
