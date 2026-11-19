// GENERATED from supabase/functions/_shared/extras.ts by npm run sync:shared. Do not edit here.
// Extras for the Autopilot: calendar invites, AI lead temperature, proposal drafts.
// deno-lint-ignore-file no-explicit-any
import { aiChat, parseJsonLoose, type AIConfig } from "./ai.ts";

// ───────────── Calendar invite (.ics) — works with Google, Outlook and Apple calendars ─────────────
const icsDate = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (s: string) => String(s ?? "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/[,;]/g, (m) => `\\${m}`);

export function makeIcs(o: { uid: string; startIso: string; minutes?: number; title: string; description: string; url?: string | null; organizer: string; attendee?: string | null; company?: string | null }) {
  // the invite is from the client's company (it goes to their customer), never from the product
  const company = icsText(String(o.company ?? "").trim() || "our team");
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
    `ORGANIZER;CN=${company}:mailto:${o.organizer}`,
    ...(o.attendee ? [`ATTENDEE;ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:${o.attendee}`] : []),
    "STATUS:CONFIRMED", "SEQUENCE:0",
    "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY", `DESCRIPTION:Call with ${company}`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ];
  return lines.join("\r\n");
}

export const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

// free video meeting link (Jitsi needs no account); empty base = phone calls only
export function meetingLink(base: string | null | undefined, token: string): string | null {
  const b = String(base ?? "").trim();
  if (!b || !/^https:\/\//.test(b)) return null;
  return `${b.replace(/\/?$/, "/")}Call-${token}`;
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
    `Company: ${settings.company_name || "our company"} — ${settings.about ?? ""}`,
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

// ───────────── Google Calendar (service account; the calendar is shared with it) ─────────────
const b64url = (bytes: Uint8Array | string) => {
  const u8 = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  let bin = "";
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export async function googleToken(sa: { client_email: string; private_key: string }, now = Date.now()): Promise<string> {
  const pem = String(sa.private_key ?? "").replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  if (!pem || !sa.client_email) throw new Error("The Google key file is not complete (client_email / private_key missing).");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const iat = Math.floor(now / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({
    iss: sa.client_email, scope: "https://www.googleapis.com/auth/calendar.events", aud: "https://oauth2.googleapis.com/token", iat, exp: iat + 3600,
  }))}`;
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(sig)}` }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`Google sign-in failed: ${j.error_description ?? j.error ?? res.status}`);
  return j.access_token;
}

async function googleSetup(db: any, settings: any) {
  const calId = String(settings?.google_calendar_id ?? "").trim();
  if (!calId) return null;
  const { data } = await db.from("app_secrets").select("secret").eq("name", "google_sa").maybeSingle();
  if (!data?.secret) return null;
  let sa;
  try { sa = JSON.parse(data.secret); } catch { throw new Error("The saved Google key file is not valid JSON."); }
  return { calId, token: await googleToken(sa), email: sa.client_email as string };
}

async function calendarFetch(token: string, calId: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events${path}`, {
    ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });
  if (res.status === 204) return {};
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = j?.error?.message ?? res.status;
    if (res.status === 404 || res.status === 403) throw new Error(`Google Calendar: ${msg}. Share the calendar with the service account email ("Make changes to events").`);
    throw new Error(`Google Calendar: ${msg}`);
  }
  return j;
}

// adds a booked call to the team's Google Calendar (no-op when Google Calendar isn't set up)
export async function addToGoogleCalendar(db: any, call: any, settings: any): Promise<string | null> {
  if (!call?.scheduled_at) return null;
  const g = await googleSetup(db, settings);
  if (!g) return null;
  const site = (Deno.env.get("SITE_URL") ?? "").replace(/\/$/, "");
  const end = new Date(new Date(call.scheduled_at).getTime() + 30 * 60000).toISOString();
  const ev = await calendarFetch(g.token, g.calId, "", {
    method: "POST",
    body: JSON.stringify({
      summary: `📞 ${call.name || call.organization || "Call"}${call.organization && call.name ? ` (${call.organization})` : ""}`,
      description: [
        call.topic && `About: ${call.topic}`, call.phone && `Phone: ${call.phone}`, call.email && `Email: ${call.email}`,
        call.meet_url && `Video link: ${call.meet_url}`, `Booked by: ${call.booked_via ?? "chatbot"}`, site && `Open in app: ${site}/calls`,
      ].filter(Boolean).join("\n"),
      location: call.meet_url ?? undefined,
      start: { dateTime: call.scheduled_at, timeZone: "Asia/Kolkata" },
      end: { dateTime: end, timeZone: "Asia/Kolkata" },
      reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 30 }, { method: "popup", minutes: 10 }] },
    }),
  });
  if (ev?.id) await db.from("calls").update({ google_event_id: ev.id }).eq("id", call.id);
  return ev?.id ?? null;
}

export async function removeFromGoogleCalendar(db: any, call: any, settings: any) {
  if (!call?.google_event_id) return;
  const g = await googleSetup(db, settings);
  if (!g) return;
  await calendarFetch(g.token, g.calId, `/${encodeURIComponent(call.google_event_id)}`, { method: "DELETE" }).catch(() => {});
  await db.from("calls").update({ google_event_id: null }).eq("id", call.id);
}

// Settings → "Test Google Calendar": adds an event in 1 hour, then removes it
export async function testGoogleCalendar(db: any, settings: any) {
  const g = await googleSetup(db, settings);
  if (!g) return { error: "Paste the Google key file and your calendar ID first, then Save." };
  const start = new Date(Date.now() + 3600000).toISOString();
  const ev = await calendarFetch(g.token, g.calId, "", {
    method: "POST",
    body: JSON.stringify({ summary: "Calendar connection test — can be deleted", start: { dateTime: start, timeZone: "Asia/Kolkata" }, end: { dateTime: new Date(Date.now() + 5400000).toISOString(), timeZone: "Asia/Kolkata" } }),
  });
  await calendarFetch(g.token, g.calId, `/${encodeURIComponent(ev.id)}`, { method: "DELETE" });
  return { ok: true, service_account: g.email };
}
