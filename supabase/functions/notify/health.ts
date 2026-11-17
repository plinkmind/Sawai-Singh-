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
  area: "setup" | "automation" | "sources" | "chat" | "meetings" | "email" | "data";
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
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function healthCheck(s: Snapshot): Finding[] {
  const out: Finding[] = [];
  const st = s.settings ?? {};
  const running = s.orgState === "running";

  // ── setup ──
  if (s.offerings === 0) out.push({ id: "no_offerings", level: "problem", area: "setup", link: "/settings",
    title: "Nothing to sell is set up", detail: "Without offerings the agents have nothing to search for and the chatbot has nothing to talk about. Add them in Settings → Business profile." });
  if (!String(st.ai_base_url ?? "").trim() || !String(st.ai_model ?? "").trim()) out.push({ id: "no_ai", level: "warning", area: "setup", link: "/settings/knowledge",
    title: "No AI model is connected", detail: "The chatbot and the opportunity matching then work on fixed rules only. Connect a model in Settings → Bot knowledge → Autopilot for real conversations and smarter matching." });
  if (s.setupDone && s.offerings > 0 && s.orgState === "stopped") out.push({ id: "stopped", level: "info", area: "automation", link: "/automation",
    title: "The automation is stopped", detail: "No searching, no emails, no summaries. Start it in Automation when you are ready." });

  // ── is the schedule reaching the agents? ──
  if (running) {
    const quiet = s.lastFinished ? s.now - new Date(s.lastFinished).getTime() : Infinity;
    if (quiet > 3 * HOUR) out.push({ id: "schedule", level: "problem", area: "automation", link: "/automation/agents",
      title: "The agents are switched on, but nothing has run for hours",
      detail: "The 2-minute schedule is probably not reaching the orchestrator. Run supabase/migrations/024_orchestrator_schedule.sql with your project ref and CRON_SECRET (UPDATE-BATCH6.md, section 2)." });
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
    detail: !s.brevoReady ? "The BREVO_API_KEY secret is not set on the server (Supabase → Edge Functions → Secrets)." : "Add a sender email address in Settings → Bot knowledge." });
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
};
