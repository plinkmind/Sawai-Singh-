// The Health Monitor: checks the whole app and decides what is wrong, and which of those
// problems it may fix by itself. No database or network here, so every rule can be tested.
//
// It only fixes what is safe and can be undone. It never deletes anything, never changes a
// lead, an opportunity or a meeting, and never touches code. Everything else it reports, with
// what to do.
// deno-lint-ignore-file no-explicit-any

const HOUR = 3600000;
const DAY = 24 * HOUR;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export type Fix =
  | { kind: "recover_tasks" }
  | { kind: "resume_chats"; ids: string[] }
  | { kind: "website_timeout" }
  | { kind: "pause_sources"; ids: string[] }
  | { kind: "call_hours"; value: string }
  | { kind: "alert_emails"; value: string };

export type Finding = {
  id: string;                              // stable, so a problem is only announced once
  level: "problem" | "warning" | "info";
  area: "setup" | "automation" | "agents" | "sources" | "chat" | "meetings" | "email" | "data";
  title: string;
  detail: string;
  link: string;
  fix?: Fix;                               // fixed automatically
  fixed?: string;                          // what was done, in plain words
};

export type Snapshot = {
  now: number;
  orgState: string;                        // running | paused | stopped
  setupDone: boolean;
  settings: any;                           // bot_settings
  brevoReady: boolean;                     // the email key is set on the server
  offerings: number;
  agents: any[];                           // kind, status, last_error, last_error_at, last_activity_at, paused
  stuckTasks: number;                      // running tasks not heard from for 20+ minutes
  lastFinished: string | null;             // newest finished agent task
  website: any | null;                     // status, last_crawled_at, created_at, last_error
  sources: any[];                          // id, name, active, auto, last_error, empty_runs
  humanChats: any[];                       // conversations with status "human": id, last_message_at, agent_replies
  chatErrors: { count: number; last: string | null };   // chatbot errors in the last 24 hours
  calls: any[];                            // status, scheduled_at, created_at, name, organization
  expiredOpps: number;                     // still "new" though their deadline passed
  duplicateLeads: number;                  // leads sharing an email or phone with another open lead
  // ── optional: how the chatbot converts, and how each agent is working ──
  chats?: ChatRow[];                       // chatbot conversations of the last 7 days (not Autopilot emails)
  aiFailures?: { count: number; last: string | null };  // the AI model failed to answer, last 24 hours
  tasks?: TaskRow[];                       // agent tasks of the last 3 days
  newOpps3d?: number;                      // opportunities found in the last 3 days
  waitingMatches?: number;                 // strong matches with an email that the Sales Rep hasn't written to (2h+)
};

export type ChatRow = {
  id: string; channel: string; status: string; last_message_at: string;
  visitor_msgs: number; has_contact: boolean; booked: boolean;
  step: string | null; unknown: number; ai_turns: number; unanswered: string[];
};
export type TaskRow = { agent: string; status: string; created_at: string; finished_at: string | null; error: string | null };

// ───────────── the chatbot: where visitors are lost ─────────────
const BOOKING_STEPS: Record<string, string> = {
  ask_name: "asked for their name", ask_contact: "asked for their phone number or email",
  ask_org: "asked for their organisation", ask_time: "shown the call times",
};

export type Funnel = {
  chats: number; talked: number; contact: number; booked: number;
  left: Record<string, number>; leftTotal: number; topLeft: string | null;
  oneAndDone: number; visitorMsgs: number; unknown: number; aiTurns: number; samples: string[];
};

export function chatFunnel(rows: ChatRow[], now: number): Funnel {
  const idle = (c: ChatRow) => now - new Date(c.last_message_at).getTime() > 30 * 60000;
  const left: Record<string, number> = {};
  for (const c of rows) if (idle(c) && !c.booked && c.step && BOOKING_STEPS[c.step]) left[c.step] = (left[c.step] ?? 0) + 1;
  const leftTotal = Object.values(left).reduce((a, b) => a + b, 0);
  const topLeft = Object.entries(left).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const samples = [...new Set(rows.flatMap((c) => c.unanswered ?? []).map((t) => t.trim()).filter(Boolean))].slice(0, 3);
  return {
    chats: rows.length,
    talked: rows.filter((c) => c.visitor_msgs >= 2).length,
    contact: rows.filter((c) => c.has_contact).length,
    booked: rows.filter((c) => c.booked).length,
    left, leftTotal, topLeft,
    oneAndDone: rows.filter((c) => c.visitor_msgs <= 1 && idle(c) && !c.has_contact).length,
    visitorMsgs: rows.reduce((a, c) => a + c.visitor_msgs, 0),
    unknown: rows.reduce((a, c) => a + (c.unknown ?? 0), 0),
    aiTurns: rows.reduce((a, c) => a + (c.ai_turns ?? 0), 0),
    samples,
  };
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

function chatFindings(s: Snapshot, aiOn: boolean): Finding[] {
  const out: Finding[] = [];
  const st = s.settings ?? {};
  if ((s.aiFailures?.count ?? 0) >= 3) out.push({ id: "ai_failing", level: "problem", area: "chat", link: "/settings/knowledge",
    title: `The AI model failed ${s.aiFailures!.count} times in the last 24 hours`,
    detail: `So the chatbot fell back to its fixed menu. Usually a wrong or expired API key, no credit left, or a wrong model name. Latest: ${String(s.aiFailures!.last ?? "").replace(/^Chatbot AI failed: /, "").slice(0, 180)}` });
  const rows = s.chats;
  if (!rows || rows.length < 5) return out;                 // too few chats to judge
  const f = chatFunnel(rows, s.now);
  if (f.chats >= 10 && f.contact === 0) out.push({ id: "chat_no_leads", level: "problem", area: "chat", link: "/conversations",
    title: `${f.chats} chats this week, but nobody left a phone number or email`,
    detail: f.topLeft ? `Most left when the bot ${BOOKING_STEPS[f.topLeft]}.` : "Open a few chats in AI Conversations to see where they stop." });
  else if (f.chats >= 10 && f.booked === 0 && f.contact > 0) out.push({ id: "chat_no_calls", level: "warning", area: "chat", link: "/conversations",
    title: `${f.contact} visitors shared their contact this week, but none booked a call`,
    detail: "Call them back from Leads. If the offered call times don't suit people, add more in Settings → Bot knowledge → Call hours." });
  const started = f.leftTotal + f.booked;
  if (f.leftTotal >= 3 && pct(f.leftTotal, started) >= 30) {
    const advice: Record<string, string> = {
      ask_name: "Asking for a name first puts some people off. With an AI model leading the chat, visitors get answers before being asked anything.",
      ask_contact: "Many people don't want to give a number before they know the price or details. Add FAQs with prices and what's included, so the bot can answer first.",
      ask_org: "Asking for the organisation loses people. Most of it can be asked on the call instead.",
      ask_time: "The call times offered don't suit them. Add more times in Settings → Bot knowledge → Call hours (e.g. 10:00, 12:00, 16:00, 18:00).",
    };
    out.push({ id: "chat_booking_dropoff", level: "warning", area: "chat", link: "/settings/knowledge",
      title: `${f.leftTotal} of ${started} visitors who started booking a call left half-way`,
      detail: `Most left when ${BOOKING_STEPS[f.topLeft!]} (${f.left[f.topLeft!]}). ${advice[f.topLeft!]}` });
  }
  if (f.visitorMsgs >= 20 && pct(f.unknown, f.visitorMsgs) >= 20) out.push({ id: "chat_not_understood", level: "warning", area: "chat", link: "/settings/knowledge",
    title: `The bot couldn't answer ${pct(f.unknown, f.visitorMsgs)}% of what visitors wrote`,
    detail: `${f.samples.length ? `For example: “${f.samples.join("”, “")}”. ` : ""}${aiOn ? (st.bot_ai_first === false ? "Turn on “Let the AI model lead chatbot conversations” and add FAQs for these questions." : "Add FAQs for these questions in Bot knowledge.") : "Connect an AI model in Bot knowledge → Autopilot, and add FAQs for these questions."}` });
  if (f.chats >= 10 && pct(f.oneAndDone, f.chats) >= 60) out.push({ id: "chat_one_and_done", level: "info", area: "chat", link: "/settings/knowledge",
    title: `${pct(f.oneAndDone, f.chats)}% of visitors wrote once and left`,
    detail: "The first answer isn't keeping them. A shorter welcome that asks what they need (instead of a long menu) usually helps; with an AI model leading the chat, the first answer is written for their question." });
  return out;
}

// ───────────── the agents: is each one doing its job? ─────────────
export const AGENT_MINUTES: Record<string, number> = {
  orchestrator: 10080, web_scout: 30, opportunity_finder: 20, lead_qualifier: 180, sales_rep: 15,
  meeting_scheduler: 5, sales_manager: 240, assistant: 30, health_monitor: 360,
};

export type AgentRow = {
  kind: string; name: string; state: "ok" | "late" | "failing" | "waiting" | "paused" | "off";
  runs: number; failed: number; lastRun: string | null; note: string;
};

export function agentBoard(s: Snapshot): AgentRow[] {
  const day = s.now - DAY;
  return s.agents.map((a) => {
    const mine = (s.tasks ?? []).filter((t) => t.agent === a.kind);
    const recent = mine.filter((t) => t.finished_at && new Date(t.finished_at).getTime() >= day);
    const runs = recent.length;
    const failed = recent.filter((t) => t.status === "failed").length;
    const lastRun = mine.filter((t) => t.finished_at).map((t) => t.finished_at!).sort().pop() ?? a.last_activity_at ?? null;
    const every = Number(a.every_minutes) || AGENT_MINUTES[a.kind] || 60;
    const late = lastRun ? s.now - new Date(lastRun).getTime() > Math.max(3 * every, every + 120) * 60000 : false;
    const queuedLong = mine.some((t) => t.status === "queued" && s.now - new Date(t.created_at).getTime() > 45 * 60000);
    const lastErr = [...recent].reverse().find((t) => t.status === "failed")?.error ?? a.last_error ?? "";
    let state: AgentRow["state"] = "ok";
    let note = runs ? `${runs} run${runs === 1 ? "" : "s"} today` : "";
    if (s.orgState !== "running") { state = "off"; note = "Automation is not running"; }
    else if (a.paused) { state = "paused"; note = "Paused"; }
    else if (a.waiting_for) { state = "waiting"; note = String(a.waiting_for); }
    else if (runs >= 3 && failed / runs >= 0.5) { state = "failing"; note = `${failed} of ${runs} runs failed: ${String(lastErr).slice(0, 140)}`; }
    else if (a.kind !== "orchestrator" && (late || queuedLong)) { state = "late"; note = queuedLong ? "Its task is waiting in the queue but isn't being picked up" : `Hasn't run since ${new Date(lastRun!).toISOString().slice(0, 16).replace("T", " ")} UTC`; }
    return { kind: a.kind, name: AGENT_NAMES[a.kind] ?? a.kind, state, runs, failed, lastRun, note };
  });
}

function agentFindings(s: Snapshot, scheduleDown: boolean): Finding[] {
  const out: Finding[] = [];
  const st = s.settings ?? {};
  for (const r of agentBoard(s)) {
    if (r.state === "failing" && !s.agents.find((a) => a.kind === r.kind && a.status === "error")) out.push({ id: `agent_failing_${r.kind}`, level: "warning", area: "agents", link: "/automation/agents",
      title: `${r.name} fails more often than it works`, detail: r.note });
    if (r.state === "late" && !scheduleDown) out.push({ id: `agent_late_${r.kind}`, level: "warning", area: "agents", link: "/automation/agents",
      title: `${r.name} is behind schedule`, detail: `${r.note}. The other agents run, so this one is probably stuck behind a long task; press Run now on its card.` });
    if (r.state === "waiting") out.push({ id: `agent_waiting_${r.kind}`, level: "info", area: "agents", link: "/automation/agents",
      title: `${r.name} is waiting for you`, detail: r.note });
  }
  if (s.orgState === "running" && s.tasks) {
    const finderRuns = s.tasks.filter((t) => t.agent === "opportunity_finder" && t.status === "done").length;
    if (finderRuns >= 6 && s.newOpps3d === 0) out.push({ id: "finder_dry", level: "warning", area: "agents", link: "/automation",
      title: `The Opportunity Finder searched ${finderRuns} times in 3 days and found nothing new`,
      detail: "The sources are working but nothing matches. Add more words people use for what you sell (Business profile → offerings), or turn on more sources in Automation." });
  }
  if (st.autopilot_on && s.orgState === "running" && (s.waitingMatches ?? 0) >= 3) out.push({ id: "sales_rep_idle", level: "warning", area: "agents", link: "/opportunities",
    title: `${s.waitingMatches} strong matches with an email are waiting, but the Sales Rep hasn't written to them`,
    detail: "Check that the AI Sales Representative isn't paused and that the email setup works (Bot knowledge → Autopilot → send a test)." });
  return out;
}


const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// its own model, or the owner's shared one (ai_shared is filled in by index.ts from org_setup)
// deno-lint-ignore no-explicit-any
const aiReady = (st: any) => !!st.ai_shared || !!(String(st.ai_base_url ?? "").trim() && String(st.ai_model ?? "").trim());

export function healthCheck(s: Snapshot): Finding[] {
  const out: Finding[] = [];
  const st = s.settings ?? {};
  const running = s.orgState === "running";

  // ── setup ──
  if (s.offerings === 0) out.push({ id: "no_offerings", level: "problem", area: "setup", link: "/settings",
    title: "Nothing to sell is set up", detail: "Without offerings the agents have nothing to search for and the chatbot has nothing to talk about. Add them in Settings → Business profile." });
  if (!aiReady(st)) out.push({ id: "no_ai", level: "warning", area: "setup", link: "/settings/knowledge",
    title: "No AI model is connected", detail: "The chatbot and the opportunity matching then work on fixed rules only. Connect a model in Settings → Bot knowledge → Autopilot for real conversations and smarter matching." });
  if (s.setupDone && s.offerings > 0 && s.orgState === "stopped") out.push({ id: "stopped", level: "info", area: "automation", link: "/automation",
    title: "The automation is stopped", detail: "No searching, no emails, no summaries. Start it in Automation when you are ready." });

  // ── is the schedule reaching the agents? ──
  if (running) {
    const quiet = s.lastFinished ? s.now - new Date(s.lastFinished).getTime() : Infinity;
    if (quiet > 3 * HOUR) out.push({ id: "schedule", level: "problem", area: "automation", link: "/automation/agents",
      title: "The agents are switched on, but nothing has run for hours",
      detail: "The 2-minute schedule is probably not reaching the orchestrator. In the Supabase SQL editor run: select * from plinkmind_schedule_status(); (401 = the CRON_SECRET differs; no rows = run plinkmind_schedule(...) as in the Setup guide)." });
  }
  if (s.stuckTasks > 0) out.push({ id: "stuck_tasks", level: "warning", area: "automation", link: "/automation/agents",
    title: `${plural(s.stuckTasks, "task was", "tasks were")} stuck`, detail: "A task stopped answering part-way.", fix: { kind: "recover_tasks" },
    fixed: "Put back in the queue to run again." });
  const broken = s.agents.filter((a) => a.last_error && a.last_error_at && s.now - new Date(a.last_error_at).getTime() < DAY && a.status === "error");
  for (const a of broken) out.push({ id: `agent_${a.kind}`, level: "problem", area: "automation", link: "/automation/agents",
    title: `${AGENT_NAMES[a.kind] ?? a.kind} failed three times in a row`, detail: String(a.last_error).slice(0, 220) });
  const paused = s.agents.filter((a) => a.paused);
  if (running && paused.length) out.push({ id: "agents_paused", level: "info", area: "automation", link: "/automation/agents",
    title: `${plural(paused.length, "agent is", "agents are")} paused on its own`, detail: paused.map((a) => AGENT_NAMES[a.kind] ?? a.kind).join(", ") });

  // ── website ──
  const w = s.website;
  if (w?.status === "analysing" && s.now - new Date(w.last_crawled_at ?? w.created_at).getTime() > 45 * 60000) out.push({ id: "website_hung", level: "warning", area: "setup", link: "/settings",
    title: "Reading your website hung", detail: "It has said “reading” for more than 45 minutes.", fix: { kind: "website_timeout" },
    fixed: "Marked as failed, so you can press Read again in Business profile." });

  // ── sources ──
  const failingAuto = s.sources.filter((x) => x.active && x.auto && x.last_error && Number(x.empty_runs) >= 8);
  if (failingAuto.length) out.push({ id: "auto_sources_failing", level: "warning", area: "sources", link: "/automation",
    title: `${plural(failingAuto.length, "automatic search keeps", "automatic searches keep")} failing`,
    detail: failingAuto.slice(0, 3).map((x) => x.name.replace(/^Auto · /, "")).join("; ") + (failingAuto.length > 3 ? "…" : ""),
    fix: { kind: "pause_sources", ids: failingAuto.map((x) => x.id) }, fixed: "Paused, with a note saying why. Turn them on again in Automation → Sources." });
  const failingOwn = s.sources.filter((x) => x.active && !x.auto && x.last_error && Number(x.empty_runs) >= 8);
  if (failingOwn.length) out.push({ id: "own_sources_failing", level: "warning", area: "sources", link: "/automation",
    title: `${plural(failingOwn.length, "source you turned on keeps", "sources you turned on keep")} failing`,
    detail: `${failingOwn.slice(0, 3).map((x) => x.name).join("; ")}. Press Test on the card to see why, or turn it off.` });
  const on = s.sources.filter((x) => x.active).length;
  if (running && s.offerings > 0 && on === 0) out.push({ id: "no_sources", level: "problem", area: "sources", link: "/automation",
    title: "No source is switched on", detail: "Nothing can be found. Turn on Automatic searches in Automation → Sources." });

  // ── chatbot ──
  const waiting = s.humanChats.filter((c) => !Number(c.agent_replies) && s.now - new Date(c.last_message_at).getTime() > 2 * HOUR);
  if (waiting.length) out.push({ id: "chats_waiting", level: "warning", area: "chat", link: "/conversations",
    title: `${plural(waiting.length, "chat was", "chats were")} handed to the team but nobody answered`,
    detail: "The visitors were left without a reply.", fix: { kind: "resume_chats", ids: waiting.map((c) => c.id) },
    fixed: "Handed back to the chatbot, which answers if they write again." });
  if (s.chatErrors.count >= 3) out.push({ id: "chat_errors", level: "warning", area: "chat", link: "/conversations",
    title: `The chatbot hit ${s.chatErrors.count} errors in the last 24 hours`, detail: `Latest: ${String(s.chatErrors.last ?? "").slice(0, 200)}` });
  const hours = String(st.call_hours ?? "").trim();
  if (hours && !hours.split(",").some((h) => /^\s*\d{1,2}:\d{2}\s*$/.test(h))) out.push({ id: "call_hours", level: "warning", area: "chat", link: "/settings/knowledge",
    title: "The chatbot's call hours can't be read", detail: `“${hours.slice(0, 40)}” has no time like 11:00, so visitors were offered no call times.`,
    fix: { kind: "call_hours", value: "11:00,15:00,17:00" }, fixed: "Set to 11:00, 15:00 and 17:00. Change them in Settings → Bot knowledge." });

  // ── meetings ──
  const past = s.calls.filter((c) => c.status === "scheduled" && c.scheduled_at && s.now - new Date(c.scheduled_at).getTime() > 12 * HOUR);
  if (past.length) out.push({ id: "calls_past", level: "warning", area: "meetings", link: "/meetings",
    title: `${plural(past.length, "past meeting is", "past meetings are")} still marked as upcoming`, detail: "Mark each one done or missed, so the reports and the lead stages are right." });
  const unconfirmed = s.calls.filter((c) => c.status === "requested" && s.now - new Date(c.created_at).getTime() > 2 * DAY);
  if (unconfirmed.length) out.push({ id: "calls_unconfirmed", level: "problem", area: "meetings", link: "/meetings",
    title: `${plural(unconfirmed.length, "call request has", "call requests have")} waited 2+ days for a time`,
    detail: unconfirmed.slice(0, 4).map((c) => c.organization || c.name || "Visitor").join(", ") });

  // ── email ──
  const sender = String(st.sender_email ?? "").trim();
  if (st.autopilot_on && (!s.brevoReady || !EMAIL.test(sender))) out.push({ id: "email_setup", level: "problem", area: "email", link: "/settings/knowledge",
    title: "Autopilot is on, but emails can't be sent",
    detail: !s.brevoReady ? "No Brevo API key: save yours in Settings → Bot knowledge → Email (or set the BREVO_API_KEY secret on the server)." : "Add a sender email address in Settings → Bot knowledge." });
  const alerts = String(st.alert_emails ?? "").split(/[,;\s]+/).map((e) => e.trim()).filter(Boolean);
  const good = alerts.filter((e) => EMAIL.test(e));
  if (alerts.length && good.length && good.length < alerts.length) out.push({ id: "alert_emails", level: "warning", area: "email", link: "/settings/knowledge",
    title: "Some alert email addresses are not valid", detail: alerts.filter((e) => !EMAIL.test(e)).join(", ").slice(0, 200),
    fix: { kind: "alert_emails", value: good.join(", ") }, fixed: `Removed them; alerts now go to ${good.join(", ")}.` });
  if (!good.length) out.push({ id: "no_alert_emails", level: "warning", area: "email", link: "/settings/knowledge",
    title: "Nobody gets alert emails", detail: "Booked calls, replies and daily lists are only shown in the app. Add your address in Settings → Bot knowledge." });
  if (st.brief_on && !(st.has_secret?.wa_token && String(st.wa_phone_number_id ?? "").trim())) out.push({ id: "brief_whatsapp", level: "warning", area: "email", link: "/automation/agents",
    title: "The daily summary is on, but WhatsApp is not connected", detail: "It is sent by email only. Connect WhatsApp in Settings → Bot knowledge → Channels." });

  // ── data ──
  if (s.expiredOpps >= 5) out.push({ id: "expired_opps", level: "info", area: "data", link: "/opportunities",
    title: `${s.expiredOpps} opportunities passed their deadline without an answer`, detail: "Dismiss the ones you won't pursue to keep the list clean." });
  if (s.duplicateLeads >= 2) out.push({ id: "duplicate_leads", level: "info", area: "data", link: "/leads",
    title: `${s.duplicateLeads} leads share an email or phone with another lead`, detail: "Probably the same person twice. Merge or delete the extra ones." });

  // ── how the chatbot converts, and how each agent works ──
  const aiOn = aiReady(st);
  out.push(...chatFindings(s, aiOn), ...agentFindings(s, out.some((f) => f.id === "schedule")));

  const rank = { problem: 0, warning: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/** 100 = nothing to report. Problems cost 15, warnings 5; what was fixed costs nothing. */
export function healthScore(findings: Finding[]): number {
  let score = 100;
  for (const f of findings) if (!f.fix) score -= f.level === "problem" ? 15 : f.level === "warning" ? 5 : 0;
  return Math.max(0, score);
}

const AGENT_NAMES: Record<string, string> = {
  orchestrator: "Master Orchestrator", web_scout: "Web Scout", opportunity_finder: "Opportunity Finder", lead_qualifier: "Lead Qualification",
  sales_rep: "AI Sales Representative", meeting_scheduler: "Meeting Scheduler", sales_manager: "Sales Manager", assistant: "Assistant",
  health_monitor: "Health Monitor",
};
