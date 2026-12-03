// More ways to reach a client: WhatsApp (approved template), a fresh email to old
// non-replies, and a call script for phone-only leads. Pure logic, no database.
// deno-lint-ignore-file no-explicit-any

import type { ChatMsg } from "./ai.ts";
import { type Ctx, type Mail, cleanTitle, company, greeting, isProspect, offerName, orgName, pitchLine, short } from "./brain.ts";

// A number WhatsApp can deliver to ("919829012345"), or null.
// Indian mobiles (10 digits starting 6–9) in any usual spelling; other countries only when written with "+".
export function waNumber(raw: unknown): string | null {
  const text = String(raw ?? "");
  // an Indian mobile anywhere in the text (a field can hold "Mob: …, Off: …")
  const m = text.replace(/[()]/g, " ").match(/(?:\+?91[\s-]*|\b0)?([6-9]\d{4}[\s-]?\d{5})(?!\d)/);
  if (m) {
    const ten = m[1].replace(/\D/g, "");
    if (ten.length === 10) return `91${ten}`;
  }
  const intl = text.match(/\+\s*([1-9][\d\s().-]{6,18}\d)/);
  if (intl) {
    const d = intl[1].replace(/\D/g, "");
    if (d.length >= 8 && d.length <= 15 && !d.startsWith("91")) return d;
  }
  return null;
}

const oneLine = (s: unknown, n: number) => short(String(s ?? "").replace(/\s+/g, " ").trim(), n);

// the body of an approved template with {{1}} = name and {{2}} = topic
export function waTemplate(name: string, lang: string, params: string[]) {
  return {
    type: "template",
    template: {
      name,
      language: { code: lang || "en" },
      components: [{ type: "body", parameters: params.map((p) => ({ type: "text", text: oneLine(p, 60) || "-" })) }],
    },
  };
}

// "Ravi" from "Ravi Kumar" / "Dr. Meena Sharma"; "there" when there is no real name
export function firstName(raw: unknown): string {
  const words = String(raw ?? "").replace(/@.*/, "").replace(/\b(dr|mr|mrs|ms|shri|smt|prof)\.?\s+/gi, "").trim().split(/\s+/);
  const w = words[0] ?? "";
  if (!/^[A-Za-z][A-Za-z'-]{1,30}$/.test(w)) return "there";
  if (/^(the|principal|director|manager|sir|madam|team|admin|info|sales|office|hr)$/i.test(w)) return "there";
  return w[0].toUpperCase() + w.slice(1);
}

// what the message is about, short enough for a template value
export function topicOf(ctx: Ctx): string {
  return oneLine(ctx.offering?.name || cleanTitle(ctx.opp.title ?? "") || "your requirement", 60);
}

// One fresh email, weeks after they didn't reply: a new reason to talk, not "just following up".
export function reengageEmail(ctx: Ctx): Mail {
  const about = isProspect(ctx) ? `${offerName(ctx)} for ${orgName(ctx)}` : `“${short(cleanTitle(ctx.opp.title ?? ""), 80)}”`;
  return {
    subject: "",
    paragraphs: [
      greeting(ctx),
      `A few weeks ago I wrote to you about ${about}. Plans often change, so I wanted to check whether this is back on your list for the coming months.`,
      pitchLine(ctx),
      "If a short call would help, pick a time below. If not, no reply is needed and I won't write again.",
    ],
    cta: { label: "Pick a call time", url: ctx.bookingLink },
  };
}

// The AI writes a short call script for the team (never sent to the client).
export function callScriptPrompt(ctx: Ctx): ChatMsg[] {
  const facts = [
    `Our company: ${company(ctx)}`,
    `What we sell here: ${offerName(ctx)}${ctx.offering?.description ? ` — ${ctx.offering.description}` : ""}`,
    `The opportunity: ${cleanTitle(ctx.opp.title ?? "")}`,
    ctx.opp.summary ? `Details: ${short(String(ctx.opp.summary), 600)}` : "",
    ctx.opp.contactName ? `Contact: ${ctx.opp.contactName}` : "",
    ctx.settings?.signer_name ? `Caller: ${ctx.settings.signer_name}` : "",
  ].filter(Boolean).join("\n");
  return [
    {
      role: "system",
      content:
        "You write a short phone-call script for an Indian B2B salesperson calling a possible client for the first time. " +
        "Plain text, max 140 words, in this order: Opening (who we are, why we call, one line), 3 short questions to find the need, decision maker and timeline, " +
        "Value (one line), Ask (book a 15-minute meeting or get the right email), If busy (one line). " +
        "No prices, no promises, no links, no made-up facts. Use only the facts given.",
    },
    { role: "user", content: facts },
  ];
}

export function cleanCallScript(raw: unknown): string | null {
  const t = String(raw ?? "").trim();
  if (t.length < 30 || t.length > 1500) return null;
  if (/https?:\/\/|www\./i.test(t)) return null;
  return t;
}
