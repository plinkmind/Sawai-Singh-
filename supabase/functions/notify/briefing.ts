// The Sales Manager and the Assistant: the thinking, without the database or the network,
// so every rule here can be tested.
//
//   managerItems()   what needs a person today, most important first
//   sourceVerdicts() which automatic searches only bring rejects (to pause) or deserve a look
//   scoreAdvice()    whether the minimum match % should move, from what the team accepted and rejected
//   briefText()      the daily summary, as sent on WhatsApp and email
//   briefDue()       is it time for today's summary (India time)
// deno-lint-ignore-file no-explicit-any

const DAY = 86400000;
const HOUR = 3600000;
const IST = 330 * 60000;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const nameOf = (l: any) => String(l?.name || l?.organization || l?.org_name || l?.title || "Unnamed").slice(0, 70);

export type ManagerItem = { level: "high" | "medium"; kind: string; title: string; detail: string; link: string; count: number };

export type PipelineData = {
  leads: any[];          // id, name, organization, stage, temperature, assigned_to, updated_at
  opportunities: any[];  // id, title, org_name, status, match_score, deadline, contact_status, created_at
  calls: any[];          // id, name, organization, status, scheduled_at, meet_url
  conversations: any[];  // id, unread, status, last_message_at
  agents: any[];         // kind, status, last_error, waiting_for
  sources: any[];        // id, name, active, auto, last_error
  rolesOn?: boolean;     // the team has more than one member
};

/** What a sales manager would raise today. Nothing is invented: every item counts real rows. */
export function managerItems(d: PipelineData, now = Date.now()): ManagerItem[] {
  const items: ManagerItem[] = [];
  const open = d.leads.filter((l) => !["won", "lost"].includes(l.stage));

  const cold = open.filter((l) => (l.temperature === "hot" || ["qualified", "demo_booked", "proposal"].includes(l.stage)) && now - new Date(l.updated_at).getTime() > 2 * DAY);
  if (cold.length) items.push({ level: "high", kind: "leads_cold", count: cold.length, link: "/leads",
    title: `${plural(cold.length, "good lead has", "good leads have")} had no activity for 2+ days`,
    detail: cold.slice(0, 4).map(nameOf).join(", ") + (cold.length > 4 ? ` and ${cold.length - 4} more` : "") });

  const closing = d.opportunities.filter((o) => o.status === "new" && Number(o.match_score) >= 60 && o.deadline
    && new Date(o.deadline).getTime() > now && new Date(o.deadline).getTime() - now <= 5 * DAY);
  if (closing.length) items.push({ level: "high", kind: "tenders_closing", count: closing.length, link: "/opportunities",
    title: `${plural(closing.length, "matching opportunity closes", "matching opportunities close")} within 5 days and nobody has responded`,
    detail: closing.slice(0, 3).map((o) => `${nameOf(o)} (${new Date(o.deadline).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" })})`).join("; ") });

  const requests = d.calls.filter((c) => c.status === "requested");
  if (requests.length) items.push({ level: "high", kind: "call_requests", count: requests.length, link: "/meetings",
    title: `${plural(requests.length, "prospect is", "prospects are")} waiting for a meeting time`,
    detail: requests.slice(0, 4).map(nameOf).join(", ") });

  const waiting = d.conversations.filter((c) => c.unread && c.status !== "closed" && now - new Date(c.last_message_at).getTime() > 4 * HOUR);
  if (waiting.length) items.push({ level: "high", kind: "unanswered", count: waiting.length, link: "/conversations",
    title: `${plural(waiting.length, "conversation has", "conversations have")} been waiting more than 4 hours for a reply`,
    detail: "Open AI Conversations and answer, or let the bot take them back." });

  if (d.rolesOn) {
    const unowned = open.filter((l) => !l.assigned_to && (l.temperature === "hot" || l.stage !== "new"));
    if (unowned.length) items.push({ level: "medium", kind: "unassigned", count: unowned.length, link: "/leads?owner=none",
      title: `${plural(unowned.length, "active lead has", "active leads have")} no owner`,
      detail: unowned.slice(0, 4).map(nameOf).join(", ") });
  }

  const soon = d.calls.filter((c) => c.status === "scheduled" && !c.meet_url && new Date(c.scheduled_at).getTime() > now && new Date(c.scheduled_at).getTime() - now < DAY);
  if (soon.length) items.push({ level: "medium", kind: "no_meet_link", count: soon.length, link: "/meetings",
    title: `${plural(soon.length, "meeting in the next 24 hours has", "meetings in the next 24 hours have")} no meeting link`,
    detail: soon.slice(0, 4).map(nameOf).join(", ") });

  const noContact = d.opportunities.filter((o) => o.status === "new" && Number(o.match_score) >= 60 && o.contact_status === "not_found");
  if (noContact.length) items.push({ level: "medium", kind: "no_contact", count: noContact.length, link: "/opportunities",
    title: `${plural(noContact.length, "good opportunity has", "good opportunities have")} no public contact`,
    detail: "Reply on the source page, or look the buyer up yourself." });

  const broken = d.agents.filter((a) => a.status === "error" || a.last_error);
  const stuck = d.agents.filter((a) => a.status === "waiting" && a.waiting_for);
  if (broken.length) items.push({ level: "high", kind: "agent_error", count: broken.length, link: "/automation/agents",
    title: `${plural(broken.length, "agent has", "agents have")} a problem`, detail: broken.map((a) => String(a.last_error ?? a.kind).slice(0, 120)).join(" | ") });
  if (stuck.length) items.push({ level: "medium", kind: "agent_waiting", count: stuck.length, link: "/automation/agents",
    title: `${plural(stuck.length, "agent is", "agents are")} waiting for something from you`, detail: stuck.map((a) => String(a.waiting_for).slice(0, 120)).join(" | ") });

  const on = d.sources.filter((s) => s.active);
  const failing = on.filter((s) => s.last_error);
  if (on.length >= 5 && failing.length / on.length >= 0.3) items.push({ level: "medium", kind: "sources_failing", count: failing.length, link: "/automation",
    title: `${failing.length} of ${on.length} sources could not be read`, detail: "Open Automation → Sources and click “Why?”." });

  return items.sort((a, b) => (a.level === b.level ? b.count - a.count : a.level === "high" ? -1 : 1));
}

const GOOD = new Set(["contacted"]);
const BAD = new Set(["dismissed", "waste", "deleted"]);

/**
 * Learning from results, per source (last 30 days of opportunities that someone or the AI judged):
 *   pause — an AUTOMATIC search with 12+ judged results and not one accepted
 *   flag  — a source you added with the same record: yours to decide, so it is only reported
 */
export function sourceVerdicts(sources: any[], opps: any[]): { pause: any[]; flag: any[] } {
  const by = new Map<string, { good: number; bad: number }>();
  for (const o of opps) {
    if (!o.source_id) continue;
    const t = by.get(o.source_id) ?? { good: 0, bad: 0 };
    if (GOOD.has(o.status) || o.lead_id) t.good++; else if (BAD.has(o.status)) t.bad++;
    by.set(o.source_id, t);
  }
  const pause: any[] = [];
  const flag: any[] = [];
  for (const s of sources) {
    const t = by.get(s.id);
    if (!s.active || !t || t.good > 0 || t.bad < 12) continue;
    (s.auto ? pause : flag).push({ id: s.id, name: s.name, rejected: t.bad });
  }
  return { pause, flag };
}

/**
 * Should the minimum match % move? Looks at judged opportunities just above the line
 * (within 15 points). Mostly rejected → raise by 5; mostly accepted → lower by 5.
 * Needs 20 judged ones; stays between 25 and 60. Advice only: a person changes the setting.
 */
export function scoreAdvice(opps: any[], minScore: number): { from: number; to: number; why: string } | null {
  const band = opps.filter((o) => Number(o.match_score) >= minScore && Number(o.match_score) < minScore + 15);
  const good = band.filter((o) => GOOD.has(o.status) || o.lead_id).length;
  const bad = band.filter((o) => BAD.has(o.status)).length;
  if (good + bad < 20) return null;
  const rejected = bad / (good + bad);
  if (rejected >= 0.85 && minScore < 60) return { from: minScore, to: Math.min(60, minScore + 5), why: `${Math.round(rejected * 100)}% of the ${good + bad} matches scoring ${minScore}–${minScore + 14}% were rejected` };
  if (rejected <= 0.4 && minScore > 25) return { from: minScore, to: Math.max(25, minScore - 5), why: `${Math.round((1 - rejected) * 100)}% of the ${good + bad} matches scoring ${minScore}–${minScore + 14}% were accepted, so weaker ones may be worth seeing` };
  return null;
}

// ───────────── the daily summary ─────────────
export type DayStats = {
  opportunities: number; best: string[];      // found today, and the best titles
  contacts: number;                           // contacts found today for earlier opportunities
  emails: number;                             // sales emails sent today
  leads: number; hot: number;                 // new leads today; hot leads in total
  booked: number; won: number;                // meetings booked today; deals won today
  waiting: number;                            // conversations waiting for a person
  tomorrow: { when: string; who: string }[];  // tomorrow's meetings
  today: { when: string; who: string }[];     // meetings still to come today
};

export function briefText(company: string, dayLabel: string, s: DayStats, actions: ManagerItem[]): string {
  const lines: string[] = [`*${company || "PlinkMind"} — ${dayLabel}*`, ""];
  const quiet = !s.opportunities && !s.leads && !s.booked && !s.emails && !s.won && !s.contacts;
  if (quiet) lines.push("A quiet day: nothing new was found, sent or booked.");
  else {
    lines.push("*Today*");
    lines.push(`• Opportunities found: ${s.opportunities}${s.contacts ? ` (+${plural(s.contacts, "contact", "contacts")} found for earlier ones)` : ""}`);
    for (const t of s.best.slice(0, 3)) lines.push(`   – ${t.slice(0, 90)}`);
    lines.push(`• New leads: ${s.leads}${s.hot ? ` · hot leads now: ${s.hot}` : ""}`);
    lines.push(`• Emails sent: ${s.emails}`);
    lines.push(`• Meetings booked: ${s.booked}`);
    if (s.won) lines.push(`• Deals won: ${s.won}`);
  }
  if (s.waiting) lines.push(`• Conversations waiting for you: ${s.waiting}`);
  if (s.today.length) { lines.push("", "*Still today*"); for (const m of s.today.slice(0, 5)) lines.push(`• ${m.when} — ${m.who}`); }
  lines.push("", "*Tomorrow's meetings*");
  if (s.tomorrow.length) for (const m of s.tomorrow.slice(0, 8)) lines.push(`• ${m.when} — ${m.who}`);
  else lines.push("• None booked");
  if (actions.length) {
    lines.push("", "*Manager's list*");
    actions.slice(0, 4).forEach((a, i) => lines.push(`${i + 1}. ${a.title}`));
  }
  return lines.join("\n").slice(0, 3800);
}

/** The same summary on one line, for a WhatsApp template (its text may not hold line breaks). */
export const oneLine = (text: string, max = 900) =>
  text.replace(/\*/g, "").replace(/\n\s*–\s*/g, " – ").replace(/\n+/g, " | ").replace(/\s{2,}/g, " ").replace(/(\| )+/g, "| ").trim().slice(0, max);

/** India calendar date (YYYY-MM-DD) and minutes since midnight for a moment. */
export function istClock(now = Date.now()): { date: string; minutes: number } {
  const d = new Date(now + IST);
  return { date: d.toISOString().slice(0, 10), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

/** Time for today's summary? Once a day, at or after the chosen time (India time). */
export function briefDue(now: number, time: string, lastSent: string | null): boolean {
  const m = /^(\d{2}):(\d{2})$/.exec(String(time ?? ""));
  const at = m ? Number(m[1]) * 60 + Number(m[2]) : 18 * 60 + 30;
  const c = istClock(now);
  return c.minutes >= at && String(lastSent ?? "").slice(0, 10) !== c.date;
}

/** A WhatsApp number as the API wants it: digits only, with country code. Ten digits → India (91). */
export function waNumber(raw: unknown): string | null {
  const d = String(raw ?? "").replace(/\D/g, "").replace(/^00/, "");
  if (d.length === 10) return `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : null;
}
