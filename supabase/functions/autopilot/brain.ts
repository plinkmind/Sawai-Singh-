// Autopilot brain: writes the emails and decides what to do with each reply.
// Pure logic (no database). index.ts does the sending and saving.
// Works without AI (simple rules); with an AI model set up, replies are written by the AI
// but the safety rules here always have the last word.
// deno-lint-ignore-file no-explicit-any

import type { ChatMsg } from "./ai.ts";

export type Slot = { label: string; iso: string };

export type Intent =
  | "book" // picked one of the offered call times
  | "interested" // wants to talk / wants details
  | "question" // asked something
  | "not_interested"
  | "unsubscribe"
  | "auto_reply" // out-of-office etc. → ignore
  | "bounce" // address doesn't exist
  | "human" // team must answer
  | "other";

export type Decision = {
  intent: Intent;
  reply: string; // what to email back ("" = send nothing)
  slotIndex: number | null; // 0-2 when intent = book
  requestedTime: string | null; // a time they wrote themselves
  name: string | null;
  phone: string | null;
  organization: string | null;
  summary: string; // one line for the team
  by: "rules" | "ai";
};

export type Ctx = {
  settings: any;
  offerings: any[];
  faqs: any[];
  opp: { title: string; url: string; summary?: string | null; kind?: string | null; org?: string | null; contactName?: string | null };
  offering: any | null;
  slots: Slot[];
  history: { role: string; content: string }[]; // oldest first, without the new reply
  phoneKnown: boolean;
  bookingLink: string;
};

// ───────────── small helpers ─────────────
const norm = (s: string) => ` ${String(s ?? "").toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9'@.+ ]+/g, " ").replace(/\s+/g, " ").trim()} `;
const has = (t: string, re: RegExp) => re.test(t);

export function extractPhone(text: string): string | null {
  const m = String(text ?? "").replace(/[()]/g, " ").match(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/);
  return m ? m[0].replace(/[\s-]/g, "") : null;
}

// Only the new part of an email reply: drops "On … wrote:" and quoted lines
export function newPartOfReply(text: string): string {
  const lines = String(text ?? "").replace(/\r/g, "").split("\n");
  const out: string[] = [];
  for (const l of lines) {
    if (/^\s*>/.test(l)) continue;
    if (/^\s*On .{5,200}wrote:\s*$/i.test(l)) break;
    if (/^\s*-{2,}\s*Original Message\s*-{2,}/i.test(l)) break;
    if (/^\s*From:\s.+/i.test(l) && out.length) break;
    if (/^_{5,}\s*$/.test(l) && out.length) break;
    out.push(l);
  }
  return out.join("\n").trim().slice(0, 4000);
}

const firstSentence = (s: string) => {
  const t = String(s ?? "").trim();
  const m = t.match(/^.*?[.!?](\s|$)/);
  return (m ? m[0] : t).trim();
};
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trim()}…` : s);
const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

export const slotList = (slots: Slot[]) => slots.map((s, i) => `${i + 1}. ${s.label}`).join("\n");

export function signature(settings: any): string {
  const name = String(settings?.bot_signature || "PlinkMind Sales Assistant").trim();
  const line = [settings?.website || "https://plinkmind.world", settings?.contact_phone].filter(Boolean).join(" · ");
  return `Regards,\n${name}\n${settings?.company_name || "PlinkMind"} · ${line}`;
}

const OPT_OUT = "If this isn't relevant to you, just reply \"no\" and we won't email you again.";

// ───────────── Emails the bot starts with ─────────────
const isProspect = (ctx: Ctx) => ctx.opp.kind === "prospect";
const orgName = (ctx: Ctx) => String(ctx.opp.org || ctx.opp.title || "your organisation").split(" — ")[0].trim();

export function firstEmail(ctx: Ctx, aiOpening?: string | null): { subject: string; text: string } {
  if (isProspect(ctx)) return prospectEmail(ctx, aiOpening);
  const title = short(ctx.opp.title ?? "", 90);
  const company = ctx.settings?.company_name || "PlinkMind";
  const desc = ctx.offering?.description ? firstSentence(ctx.offering.description) : "";
  const pitch = !desc
    ? `${company} builds immersive AR, VR and XR solutions for education, real estate, healthcare, drones and brand experiences.`
    : desc.toLowerCase().startsWith(company.toLowerCase())
    ? `${desc}${ctx.offering?.name ? ` (${ctx.offering.name})` : ""}`.replace(/\.\s*\((.*)\)$/, " ($1).")
    : `${company} offers ${ctx.offering?.name ?? "this"}: ${desc}`;
  const where = host(ctx.opp.url);
  const opening = aiOpening?.trim()
    ? aiOpening.trim()
    : `We came across your requirement "${title}"${where ? ` on ${where}` : ""} and wanted to reach out.`;
  const text = [
    "Hello,",
    "",
    opening,
    "",
    pitch,
    "",
    "Could we have a short 15-minute call to understand what you need? Just reply with a convenient time, " +
      `or pick one here: ${ctx.bookingLink}`,
    "",
    signature(ctx.settings),
    "",
    OPT_OUT,
  ].join("\n");
  return { subject: short(`Regarding your requirement: ${title}`, 110), text };
}

// An organisation found by the Client Finder: it has no posted requirement, so the first email introduces us
function pitchLine(ctx: Ctx): string {
  const company = ctx.settings?.company_name || "PlinkMind";
  const desc = ctx.offering?.description ? firstSentence(ctx.offering.description) : "";
  if (!desc) return `${company} builds immersive AR, VR and XR solutions for education, real estate, healthcare, drones and brand experiences.`;
  return desc.toLowerCase().startsWith(company.toLowerCase()) ? desc : `${company} offers ${ctx.offering?.name ?? "this"}: ${desc}`;
}

function prospectEmail(ctx: Ctx, aiOpening?: string | null): { subject: string; text: string } {
  const org = orgName(ctx);
  const offer = ctx.offering?.name ?? "immersive AR / VR solutions";
  const opening = aiOpening?.trim() || `I'm reaching out because ${org} could benefit from ${offer}.`;
  const first = String(ctx.opp.contactName ?? "").trim().split(/\s+/)[0];
  const text = [
    first && /^[A-Za-z][A-Za-z.'-]{1,30}$/.test(first) ? `Hello ${first},` : "Hello,",
    "",
    opening,
    "",
    pitchLine(ctx),
    "",
    `Would a short 15-minute call be useful to see if this fits ${org}? Just reply with a convenient time, or pick one here: ${ctx.bookingLink}`,
    "",
    signature(ctx.settings),
    "",
    OPT_OUT,
  ].join("\n");
  return { subject: short(`${offer} for ${org}`, 110), text };
}

export function followupEmail(ctx: Ctx): string {
  if (isProspect(ctx)) {
    return [
      "Hello,",
      "",
      `Just following up on my note about ${ctx.offering?.name ?? "our AR / VR solutions"} for ${orgName(ctx)}.`,
      `If it's of interest, a 15-minute call is enough to see if we're a fit. Reply with a convenient time, or pick one here: ${ctx.bookingLink}`,
      "",
      signature(ctx.settings),
      "",
      OPT_OUT,
    ].join("\n");
  }
  return [
    "Hello,",
    "",
    `Just following up on my earlier email about "${short(ctx.opp.title ?? "", 90)}".`,
    "If it is still open, we'd be glad to help. A 15-minute call is enough to see if we're a fit. " +
      `Reply with a convenient time, or pick one here: ${ctx.bookingLink}`,
    "",
    signature(ctx.settings),
    "",
    OPT_OUT,
  ].join("\n");
}

// The AI writes only the personal opening line of the first email; the rest is your fixed text.
export function openingPrompt(ctx: Ctx): ChatMsg[] {
  if (isProspect(ctx)) {
    return [
      {
        role: "system",
        content:
          "You write the first sentence of a polite, personal B2B introduction email from an Indian technology company to an organisation that has NOT asked for anything. " +
          "One or two sentences, max 45 words, plain text, no greeting, no signature, no links, no prices, no promises, no flattery. " +
          "Mention something specific about the organisation from its description and connect it to our offering.",
      },
      {
        role: "user",
        content: `Organisation: ${orgName(ctx)}\nAbout them (from their website): ${short(String(ctx.opp.summary ?? ""), 500)}\n` +
          `Our offering: ${ctx.offering?.name ?? "AR/VR/XR solutions"} — ${short(String(ctx.offering?.description ?? ""), 200)}`,
      },
    ];
  }
  return [
    {
      role: "system",
      content:
        "You write the first sentence of a polite B2B sales email from an Indian technology company. " +
        "One or two sentences, max 45 words, plain text, no greeting, no signature, no links, no prices, no promises. " +
        "Refer to their requirement specifically and say why we are reaching out.",
    },
    {
      role: "user",
      content: `Their requirement: ${ctx.opp.title}\nDetails: ${short(String(ctx.opp.summary ?? ""), 600)}\n` +
        `Our matching offering: ${ctx.offering?.name ?? "AR/VR/XR solutions"}`,
    },
  ];
}

export function cleanOpening(s: string | null | undefined): string | null {
  const t = String(s ?? "").replace(/\s+/g, " ").replace(/^["']|["']$/g, "").trim();
  if (t.length < 20 || t.length > 400) return null;
  if (/https?:\/\/|www\.|₹|\brs\.?\s?\d|\binr\b|\$\s?\d|^(hi|hello|dear)\b/i.test(t)) return null;
  return t;
}

// ───────────── Understanding a reply with simple rules ─────────────
const AUTO = /\b(out of (the )?office|automatic reply|auto ?reply|autoreply|on leave|away from (the )?office|vacation|annual leave|currently unavailable|will be back on)\b/;
const BOUNCE = /\b(delivery status notification|undeliverable|mail delivery (failed|subsystem)|address not found|user unknown|mailbox unavailable|recipient address rejected)\b/;
const UNSUB = /\b(unsubscribe|remove me|stop emailing|stop sending|do not (contact|email)|don't (contact|email)|dont (contact|email)|spam)\b/;
const NOT_INT =
  /\b(not interested|no thanks|no thank you|not required|no requirement|not needed|no need|not looking|we are not looking|already (have|hired|awarded|selected|finali[sz]ed|closed)|has been (awarded|closed|filled)|position (is )?filled|tender (is )?closed|not at the moment|not now|nahi chahiye|interest nahi|zarurat nahi)\b/;
const INTEREST =
  /\b(interested|sounds good|let'?s (talk|connect|discuss|speak)|call me|please call|give me a call|can we (talk|connect|speak)|share (the )?(details|proposal|quotation|quote|brochure|deck|portfolio)|send (the )?(details|proposal|quote|quotation|brochure)|yes|sure|okay|ok|go ahead|schedule|available|happy to|works for me|please connect|haan|ha ji|theek hai)\b/;
const QUESTION = /\?|\b(how much|price|pricing|cost|rate|quotation for|what is|what are|do you|can you|could you|which|timeline|how long|kitna)\b/;
const TIME = /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b|\b(today|tomorrow|kal|next week|morning|afternoon|evening)\b|\b\d{1,2}(:\d{2})?\s?(am|pm)\b|\b\d{1,2}:\d{2}\b/;

export function pickSlot(text: string, slots: Slot[]): number | null {
  if (!slots.length) return null;
  const t = norm(text);
  const m = t.match(/^ (?:option |slot |no |number )?([1-3])(?:st|nd|rd)?\b/) ?? t.match(/\b(?:option|slot|number|no)\s?([1-3])\b/);
  if (m) {
    const i = Number(m[1]) - 1;
    if (i < slots.length) return i;
  }
  const words = ["first", "second", "third"];
  for (let i = 0; i < Math.min(3, slots.length); i++) {
    if (new RegExp(`\\b${words[i]} (one|slot|option|time)\\b`).test(t)) return i;
  }
  // "Tue 4 Nov, 3:00 pm" or "Tuesday 3 pm" typed back → only if exactly one offered time fits
  const fits: number[] = [];
  for (let i = 0; i < slots.length; i++) {
    const label = norm(slots[i].label);
    const date = label.match(/ (\d{1,2}) /)?.[1];
    const wd = label.trim().slice(0, 3);
    const time = slots[i].label.toLowerCase().match(/(\d{1,2}):(\d{2})\s?(am|pm)/);
    if (!time) continue;
    const tl = ` ${String(text).toLowerCase().replace(/\s+/g, " ")} `;
    const timeOk = new RegExp(`[^\\d]${time[1]}(:${time[2]})?\\s?${time[3]}\\b`).test(tl) || new RegExp(`[^\\d]${time[1]}:${time[2]}\\b`).test(tl);
    const dayOk = (date && t.includes(` ${date} `)) || new RegExp(`\\b${wd}[a-z]*\\b`).test(t);
    if (timeOk && dayOk) fits.push(i);
  }
  return fits.length === 1 ? fits[0] : null;
}

export function ruleIntent(textIn: string, subject: string, offeredSlots: Slot[]): { intent: Intent; slotIndex: number | null } {
  const t = norm(textIn);
  const s = norm(subject);
  if (has(s, BOUNCE) || has(t, BOUNCE)) return { intent: "bounce", slotIndex: null };
  if (has(s, AUTO) || (has(t, AUTO) && t.split(" ").length < 80)) return { intent: "auto_reply", slotIndex: null };
  if (has(t, UNSUB) || /^ (stop|no|nope|nahi) $/.test(t)) return { intent: "unsubscribe", slotIndex: null };
  if (has(t, NOT_INT)) return { intent: "not_interested", slotIndex: null };
  const slot = pickSlot(textIn, offeredSlots);
  if (slot !== null) return { intent: "book", slotIndex: slot };
  if (has(t, INTEREST) || has(t, TIME)) return { intent: "interested", slotIndex: null };
  if (has(t, QUESTION)) return { intent: "question", slotIndex: null };
  return { intent: "other", slotIndex: null };
}

// Reply text used when there is no AI (and as the fallback when the AI's answer isn't safe)
export function ruleReply(intent: Intent, ctx: Ctx, opts: { slot?: Slot | null; requestedTime?: string | null; phone?: string | null } = {}): string {
  const sig = signature(ctx.settings);
  const phoneAsk = ctx.phoneKnown || opts.phone ? "" : "\nPlease also share the best phone number to reach you.";
  switch (intent) {
    case "book":
      return `Thank you! Your call is confirmed for ${opts.slot?.label} (India time). ` +
        `Our team will call you${opts.phone ? ` on ${opts.phone}` : ""}.${phoneAsk}\nIf anything changes, just reply to this email.\n\n${sig}`;
    case "interested":
      if (opts.requestedTime) {
        return `Thank you! We've noted "${opts.requestedTime}" for a call. Our team will confirm the exact time shortly.${phoneAsk}\n\n${sig}`;
      }
      if (!ctx.slots.length) return `Thank you! Our team will get in touch shortly to fix a time for a short call.${phoneAsk}\n\n${sig}`;
      return `Thank you for your reply! Happy to set up a short 15-minute call. Which of these times suits you (India time)? Just reply with 1, 2 or 3:\n\n${slotList(ctx.slots)}\n\nIf none of these work, reply with a time that does.${phoneAsk}\n\n${sig}`;
    case "not_interested":
      return `Understood, thank you for letting us know. We won't contact you about this again. All the best!\n\n${sig}`;
    case "question":
    case "human":
    case "other":
      return `Thank you for your reply! I've passed your message to our team, and they will get back to you shortly.\n\n${sig}`;
    default:
      return "";
  }
}

// ───────────── The AI prompt for a reply ─────────────
export function replyPrompt(ctx: Ctx, newReply: string): ChatMsg[] {
  const s = ctx.settings ?? {};
  const offerings = ctx.offerings.slice(0, 12).map((o) =>
    `- ${o.name}${o.category ? ` (${o.category})` : ""}: ${short(String(o.description ?? ""), 300)}` +
    `${o.use_cases ? ` Uses: ${short(String(o.use_cases), 200)}.` : ""}${o.price_range ? ` Price: ${o.price_range}.` : ""}`
  ).join("\n");
  const faqs = ctx.faqs.slice(0, 25).map((f) => `Q: ${f.question}\nA: ${short(String(f.answer ?? ""), 300)}`).join("\n");
  const system = [
    `You are the email sales assistant of ${s.company_name || "PlinkMind"}, an Indian company. You sign as "${s.bot_signature || "PlinkMind Sales Assistant"}".`,
    `About the company: ${s.about ?? ""}`,
    `Tone: ${s.tone ?? "Friendly, professional and concise."}`,
    "",
    "OUR OFFERINGS:",
    offerings || "- AR, VR and XR solutions",
    faqs ? `\nFAQS:\n${faqs}` : "",
    "",
    isProspect(ctx)
      ? `WE INTRODUCED OURSELVES TO: ${orgName(ctx)} (they did not post a requirement), offering ${ctx.offering?.name ?? "our solutions"}.`
      : `THE REQUIREMENT WE CONTACTED THEM ABOUT: ${ctx.opp.title}${ctx.opp.summary ? ` — ${short(String(ctx.opp.summary), 400)}` : ""}`,
    "",
    "YOUR GOAL: book a short 15-minute call with our team.",
    ctx.slots.length ? `FREE CALL TIMES (India time) you may offer, by number:\n${slotList(ctx.slots)}` : "There are no free call times right now: say our team will propose a time.",
    `Do we already have their phone number? ${ctx.phoneKnown ? "yes" : "no — politely ask for it once"}.`,
    "",
    "RULES:",
    "- Only use facts from OUR OFFERINGS and FAQS. Never invent prices, discounts, delivery dates, client names or promises.",
    "- If they ask something you can't answer from those facts (exact price, legal terms, custom specs), say our team will confirm on the call or by email, and set intent to \"human\" if they need an answer before a call.",
    "- Keep the reply under 120 words, plain text, no markdown, no links. End with the signature lines: Regards, then your name.",
    "- Reply in the same language the client used: English, Hindi (Devanagari) or Hinglish (Hindi in English letters).",
    "- If they clearly picked one of the free times, set intent \"book\" and slot to its number (1-3), and confirm that time.",
    "- If they suggest their own time, set intent \"interested\" and put it in requested_time.",
    "- If they say no / not interested / already done, set intent \"not_interested\" and thank them briefly.",
    "",
    'Answer ONLY with JSON: {"intent":"book|interested|question|not_interested|human|other","reply":"email text","slot":null,"requested_time":null,"name":null,"phone":null,"organization":null,"summary":"one line for our team"}',
  ].filter((x) => x !== "").join("\n");

  const msgs: ChatMsg[] = [{ role: "system", content: system }];
  for (const m of ctx.history.slice(-10)) {
    msgs.push({ role: m.role === "visitor" ? "user" : "assistant", content: short(String(m.content ?? ""), 1500) });
  }
  msgs.push({ role: "user", content: short(newReply, 3000) });
  return msgs;
}

// Is the AI's text safe to send? (no invented prices or links)
export function safeAiReply(reply: string, ctx: Ctx): boolean {
  const r = String(reply ?? "").trim();
  if (r.length < 15 || r.length > 1800) return false;
  const known = [
    ...ctx.offerings.map((o) => `${o.price_range ?? ""} ${o.description ?? ""}`),
    ...ctx.faqs.map((f) => f.answer ?? ""),
  ].join(" ").toLowerCase();
  const MONEY = /(₹|rs\.?|inr|\$|usd)\s?[\d,.]+|[\d,.]+\s?(lakh|lac|crore|k\b)/gi;
  const digitsOf = (m: string) => m.replace(/[^\d]/g, "");
  const knownAmounts = new Set((known.match(MONEY) ?? []).map(digitsOf));
  for (const m of r.match(MONEY) ?? []) {
    const digits = digitsOf(m);
    if (digits && !knownAmounts.has(digits)) return false;
  }
  const site = String(ctx.settings?.website ?? "plinkmind.world").replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  const links = r.match(/https?:\/\/[^\s)]+|www\.[^\s)]+/gi) ?? [];
  if (links.some((l) => !l.toLowerCase().includes(site) && !ctx.bookingLink.startsWith(l.replace(/[.,]$/, "")))) return false;
  return true;
}

const ALLOWED: Intent[] = ["book", "interested", "question", "not_interested", "human", "other"];

// Final decision: rules first for the safety cases, the AI for everything else.
export function decide(newReplyRaw: string, subject: string, ctx: Ctx, aiRaw: any | null): Decision {
  const text = newPartOfReply(newReplyRaw) || String(newReplyRaw ?? "").slice(0, 4000);
  const rule = ruleIntent(text, subject, ctx.slots);
  const phone = extractPhone(text);
  const base = { name: null, phone, organization: null, requestedTime: null as string | null };

  // these never go to the AI
  if (["bounce", "auto_reply", "unsubscribe"].includes(rule.intent)) {
    return { ...base, intent: rule.intent, slotIndex: null, reply: "", summary: rule.intent.replace("_", " "), by: "rules" };
  }

  if (aiRaw && typeof aiRaw === "object") {
    let intent = (ALLOWED.includes(aiRaw.intent) ? aiRaw.intent : "other") as Intent;
    let slotIndex: number | null = null;
    if (intent === "book") {
      const n = Number(aiRaw.slot);
      slotIndex = Number.isInteger(n) && n >= 1 && n <= ctx.slots.length ? n - 1 : rule.slotIndex;
      if (slotIndex === null) intent = "interested";
    }
    // the words "not interested" etc. are clear enough to trust over the AI only if the AI isn't sure
    if (rule.intent === "not_interested" && (intent === "other" || intent === "question")) intent = "not_interested";
    const aiPhone = extractPhone(String(aiRaw.phone ?? ""));
    const d: Decision = {
      intent,
      slotIndex,
      requestedTime: typeof aiRaw.requested_time === "string" && aiRaw.requested_time.trim() ? aiRaw.requested_time.trim().slice(0, 120) : null,
      name: typeof aiRaw.name === "string" && aiRaw.name.trim().length > 1 ? aiRaw.name.trim().slice(0, 80) : null,
      phone: phone ?? aiPhone,
      organization: typeof aiRaw.organization === "string" && aiRaw.organization.trim().length > 1 ? aiRaw.organization.trim().slice(0, 150) : null,
      summary: String(aiRaw.summary ?? "").slice(0, 300),
      reply: String(aiRaw.reply ?? "").trim(),
      by: "ai",
    };
    if (!safeAiReply(d.reply, ctx)) {
      // unsafe or empty AI text → our fixed text; a question the AI couldn't answer safely goes to the team
      if (d.intent === "question" || d.intent === "other") d.intent = "human";
      d.reply = ruleReply(d.intent, ctx, { slot: d.slotIndex !== null ? ctx.slots[d.slotIndex] : null, requestedTime: d.requestedTime, phone: d.phone });
      d.by = "rules";
    }
    return d;
  }

  // no AI: simple rules. Questions and anything unclear go to the team.
  let intent = rule.intent;
  if (intent === "question" || intent === "other") intent = "human";
  const requestedTime = intent === "interested" && TIME.test(norm(text)) && rule.slotIndex === null ? short(text.replace(/\s+/g, " ").trim(), 120) : null;
  return {
    ...base,
    intent,
    slotIndex: rule.slotIndex,
    requestedTime,
    reply: ruleReply(intent, ctx, { slot: rule.slotIndex !== null ? ctx.slots[rule.slotIndex] : null, requestedTime, phone }),
    summary: short(text.replace(/\s+/g, " "), 200),
    by: "rules",
  };
}
