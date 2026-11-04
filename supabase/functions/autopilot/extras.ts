// Extras for the Autopilot: calendar invites, AI lead temperature, proposal drafts.
// deno-lint-ignore-file no-explicit-any
import { aiChat, parseJsonLoose, type AIConfig } from "./ai.ts";

// ───────────── Calendar invite (.ics) — works with Google, Outlook and Apple calendars ─────────────
const icsDate = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (s: string) => String(s ?? "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/[,;]/g, (m) => `\\${m}`);

export function makeIcs(o: { uid: string; startIso: string; minutes?: number; title: string; description: string; url?: string | null; organizer: string; attendee?: string | null }) {
  const end = new Date(new Date(o.startIso).getTime() + (o.minutes ?? 30) * 60000).toISOString();
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//PlinkMind//Sales//EN", "METHOD:REQUEST", "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${o.uid}@plinkmind`,
    `DTSTAMP:${icsDate(new Date().toISOString())}`,
    `DTSTART:${icsDate(o.startIso)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsText(o.title)}`,
    `DESCRIPTION:${icsText(o.description + (o.url ? `\nJoin: ${o.url}` : ""))}`,
    ...(o.url ? [`LOCATION:${icsText(o.url)}`, `URL:${o.url}`] : []),
    `ORGANIZER;CN=PlinkMind:mailto:${o.organizer}`,
    ...(o.attendee ? [`ATTENDEE;ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:${o.attendee}`] : []),
    "STATUS:CONFIRMED", "SEQUENCE:0",
    "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY", "DESCRIPTION:Call with PlinkMind", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ];
  return lines.join("\r\n");
}

export const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

// free video meeting link (Jitsi needs no account); empty base = phone calls only
export function meetingLink(base: string | null | undefined, token: string): string | null {
  const b = String(base ?? "").trim();
  if (!b || !/^https:\/\//.test(b)) return null;
  return `${b.replace(/\/?$/, "/")}PlinkMind-${token}`;
}

// ───────────── Lead temperature: hot / warm / cold ─────────────
export type Temp = { temperature: "hot" | "warm" | "cold"; note: string; next_step: string | null };

export function ruleTemperature(lead: any, lastActivityIso: string | null, now = Date.now()): Temp {
  const days = lastActivityIso ? (now - new Date(lastActivityIso).getTime()) / 86400000 : 99;
  if (["demo_booked", "proposal"].includes(lead.stage)) {
    return { temperature: days <= 10 ? "hot" : "warm", note: lead.stage === "proposal" ? "Proposal stage — follow up to close" : "Call booked — prepare and confirm", next_step: lead.stage === "proposal" ? "Follow up on the proposal" : "Confirm the call a day before" };
  }
  if (lead.stage === "qualified") {
    const contact = lead.phone || lead.email;
    return {
      temperature: contact && days <= 5 ? "hot" : contact ? "warm" : "cold",
      note: contact ? `Interested${days > 5 ? `, no activity for ${Math.round(days)} days` : ""}` : "Interested but no contact details",
      next_step: contact ? "Call to book a demo" : "Get their phone number",
    };
  }
  return { temperature: days <= 3 && (lead.phone || lead.email) ? "warm" : "cold", note: days > 14 ? "No activity for 2+ weeks" : "New lead, not qualified yet", next_step: "Qualify: ask about need, budget and timeline" };
}

export async function aiTemperature(ai: AIConfig, lead: any, history: string, company: string): Promise<Temp | null> {
  const raw = await aiChat(ai, [
    {
      role: "system",
      content: `You are the sales manager of ${company}. Judge how likely this lead is to buy soon. ` +
        'Answer ONLY JSON: {"temperature":"hot|warm|cold","note":"why, max 15 words","next_step":"one concrete action for the salesperson, max 12 words"}',
    },
    {
      role: "user",
      content: [
        `Stage: ${lead.stage}`, `Name: ${lead.name ?? "?"}`, `Organisation: ${lead.organization ?? "?"}`,
        `Interest: ${lead.interest ?? ""}`, `Requirement: ${String(lead.requirement ?? "").slice(0, 600)}`,
        `Has phone: ${lead.phone ? "yes" : "no"}, has email: ${lead.email ? "yes" : "no"}`,
        `Last updated: ${lead.updated_at}`, `Notes: ${String(lead.notes ?? "").slice(-600)}`,
        history ? `Recent conversation:\n${history.slice(-2500)}` : "",
      ].filter(Boolean).join("\n"),
    },
  ], { json: true, maxTokens: 160, timeoutMs: 30000 });
  const j = parseJsonLoose(raw);
  if (!j || !["hot", "warm", "cold"].includes(j.temperature)) return null;
  return { temperature: j.temperature, note: String(j.note ?? "").slice(0, 200), next_step: j.next_step ? String(j.next_step).slice(0, 160) : null };
}

// ───────────── Proposal draft ─────────────
export type ProposalDraft = { intro: string; scope: string[]; timeline: string; why_us: string[]; by: "ai" | "template" };

export function templateProposal(lead: any, offering: any, company: string): ProposalDraft {
  const uses = String(offering?.use_cases ?? "").split(/[\n;,•]+/).map((s) => s.trim()).filter((s) => s.length > 3).slice(0, 5);
  return {
    intro: `Thank you for considering ${company}. Based on your requirement${lead.requirement ? ` — "${String(lead.requirement).split("\n")[0].slice(0, 160)}"` : ""}, we propose ${offering?.name ?? "our solution"}. ${String(offering?.description ?? "").split(/(?<=\.)\s/)[0] ?? ""}`.trim(),
    scope: uses.length ? uses : ["Requirement study and solution design", "Setup, installation and content", "Training for your team", "Support after go-live"],
    timeline: "Typically 2–6 weeks from order, depending on scope. We will confirm an exact plan after a short discussion.",
    why_us: ["Experience across education, real estate, healthcare and defence", "End-to-end delivery: hardware, content and training", "Local support in India"],
    by: "template",
  };
}

export async function aiProposal(ai: AIConfig, lead: any, offering: any, settings: any, faqs: any[]): Promise<ProposalDraft | null> {
  const facts = [
    `Company: ${settings.company_name || "PlinkMind"} — ${settings.about ?? ""}`,
    offering ? `Offering: ${offering.name}. ${offering.description ?? ""} Uses: ${offering.use_cases ?? ""} Best for: ${offering.target_customers ?? ""} Price: ${offering.price_range ?? "on request"}` : "",
    ...faqs.slice(0, 12).map((f) => `Q: ${f.question} A: ${f.answer}`),
  ].join("\n");
  const raw = await aiChat(ai, [
    {
      role: "system",
      content: "Write a short, professional sales proposal for an Indian client. Use ONLY the facts given; never invent prices, client names or certifications. " +
        'Answer ONLY JSON: {"intro":"2-3 sentences","scope":["4-6 short bullet points"],"timeline":"1 sentence","why_us":["3 short bullet points"]}',
    },
    { role: "user", content: `FACTS:\n${facts}\n\nCLIENT: ${lead.name ?? ""}, ${lead.organization ?? ""}, ${lead.city ?? ""}\nTHEIR REQUIREMENT: ${String(lead.requirement ?? lead.interest ?? "").slice(0, 800)}` },
  ], { json: true, maxTokens: 700, timeoutMs: 45000 });
  const j = parseJsonLoose(raw);
  if (!j?.intro || !Array.isArray(j.scope)) return null;
  const clean = (a: any) => (Array.isArray(a) ? a.map((x) => String(x).slice(0, 200)).filter(Boolean).slice(0, 8) : []);
  const known = facts.replace(/[^\d]/g, " ");
  const all = JSON.stringify(j);
  // a price the facts don't contain → don't use the AI draft
  for (const m of all.match(/(₹|rs\.?|inr)\s?[\d,.]+|[\d,.]+\s?(lakh|lac|crore)/gi) ?? []) {
    if (!known.includes(m.replace(/[^\d]/g, ""))) return null;
  }
  return { intro: String(j.intro).slice(0, 800), scope: clean(j.scope), timeline: String(j.timeline ?? "").slice(0, 300), why_us: clean(j.why_us), by: "ai" };
}
