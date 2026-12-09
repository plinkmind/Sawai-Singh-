// Autopilot brain: writes the emails and decides what to do with each reply.
// Pure logic (no database). index.ts does the sending and saving.
// Works without AI (simple rules); with an AI model set up, replies are written by the AI
// but the safety rules here always have the last word.
//
// The bot holds the whole conversation. When it doesn't know something (a price for this
// case, custom specs, a discount, legal terms) it does NOT guess: intent "ask_owner" sends a
// short holding reply, and index.ts asks the owner privately. The owner's answers come back as
// ctx.ownerFacts, which the bot may then use.
// deno-lint-ignore-file no-explicit-any

import type { ChatMsg } from "./ai.ts";

export type Slot = { label: string; iso: string };

export type Intent =
  | "book" // picked one of the offered call times (or a free time they proposed)
  | "interested" // wants to talk / wants details
  | "question" // asked something the bot can answer from known facts
  | "ask_owner" // the bot needs the owner's answer first
  | "later" // not now, maybe later → check back on a date
  | "not_interested"
  | "unsubscribe"
  | "auto_reply" // out-of-office etc. → ignore
  | "bounce" // address doesn't exist
  | "other";

export type Decision = {
  intent: Intent;
  reply: string; // body of the email back, without signature ("" = send nothing)
  slotIndex: number | null; // 0-2 when intent = book
  requestedTime: string | null; // a time / date they wrote themselves, as text
  requestedIso: string | null; // the same as an exact time (UTC ISO), when the AI could read it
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
  ownerFacts: string[]; // answers the owner gave the bot in this conversation
};

export type Mail = { subject: string; paragraphs: string[]; cta: { label: string; url: string } | null };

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
    if (/^\s*On .{5,200}$/i.test(l) && out.length && /wrote:\s*$/i.test(lines[lines.indexOf(l) + 1] ?? "")) break; // Gmail splits "On … <x@y>\nwrote:"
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
export const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trim()}…` : s);
const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

export const slotList = (slots: Slot[]) => slots.map((s, i) => `${i + 1}. ${s.label}`).join("\n");

/** Kept for other callers: the old one-line signature. Emails now get theirs from emailTemplate.ts. */
export function signature(settings: any): string {
  const name = String(settings?.signer_name || settings?.bot_signature || "Sales Assistant").trim();
  const line = [settings?.website, settings?.contact_phone].filter(Boolean).join(" · ");
  return `Regards,\n${name}\n${settings?.company_name || "our company"}${line ? ` · ${line}` : ""}`;
}

// ───────────── Emails the bot starts with ─────────────
export const isProspect = (ctx: Ctx) => ctx.opp.kind === "prospect";

// A public tender / bid: the buyer needs a bid, not a sales call
const TENDER_WORDS = /\b(e-?tenders?|tenders?|nit|rfp|rfq|eoi|expression of interest|bids?|bidding|procurement|quotations? invited|gem)\b/i;
const TENDER_SITES = /(^|\.)(eproc|etender|etenders|tenders?|gem|cppp)\b|gem\.gov\.in|eprocure\.gov\.in|tenderwizard|nprocure/i;
export function isTender(opp: { kind?: string | null; title?: string | null; url?: string | null }): boolean {
  if (opp?.kind === "tender") return true;
  if (opp?.kind === "prospect") return false;
  let hostName = "";
  try { hostName = new URL(String(opp?.url ?? "")).hostname; } catch { /* no address */ }
  return TENDER_WORDS.test(String(opp?.title ?? "")) || TENDER_SITES.test(hostName);
}

/** What the AI says before a first email: is this a real buyer, and two short personal lines. */
export type Personal = { opening?: string | null; why?: string | null; buyer?: boolean | null; fit?: number | null; reason?: string | null } | null;
export const orgName = (ctx: Ctx) => String(ctx.opp.org || ctx.opp.title || "your organisation").split(" — ")[0].trim();
export const company = (ctx: Ctx) => String(ctx.settings?.company_name || "our company").trim();
export const offerName = (ctx: Ctx) => ctx.offering?.name ?? "our solutions";
// the email button opens the chatbot: "Chat with <your chatbot's name>" (Bot knowledge → "Bot signs emails as")
export const botName = (ctx: Ctx) => short(String(ctx.settings?.bot_signature ?? "").trim() || `${company(ctx)} Assistant`, 40);
export const chatCta = (ctx: Ctx) => ({ label: `Chat with ${botName(ctx)}`, url: ctx.bookingLink });

// "Dear Ravi," when we know a plausible first name, else "Dear Sir/Madam,"
export function greeting(ctx: Ctx): string {
  const first = String(ctx.opp.contactName ?? "").trim().split(/\s+/)[0];
  if (!first || !/^[A-Za-z][A-Za-z.'-]{1,30}$/.test(first) || /^(sir|madam|team|admin|info|sales|the|mr|mrs|ms|dr|shri|smt)\.?$/i.test(first)) return "Dear Sir/Madam,";
  return `Dear ${first.charAt(0).toUpperCase()}${first.slice(1)},`;
}

// One short sentence on what we do ("PlinkMind provides …"), never a brochure-length "At X, we offer <name>: <description>".
export function pitchLine(ctx: Ctx): string {
  const words = (t: string, n: number) => {
    const w = t.split(/\s+/);
    return w.length > n ? `${w.slice(0, n).join(" ").replace(/[,;:–-]+$/, "")}.` : t;
  };
  const desc = ctx.offering?.description ? words(firstSentence(ctx.offering.description), 28) : "";
  const text = desc || (ctx.settings?.about ? words(firstSentence(ctx.settings.about), 28) : "");
  if (!text) return `${company(ctx)} provides ${offerName(ctx)}.`;
  if (/^(we|our)\b/i.test(text) || text.toLowerCase().startsWith(company(ctx).toLowerCase())) return text;
  return `${company(ctx)} provides ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}

// tender / portal titles are often SHOUTED and carry reference numbers: keep them readable
export function cleanTitle(t: string): string {
  let s = String(t ?? "").replace(/\s+/g, " ").replace(/\b(tender|bid|nit|rfp|rfq)\s*(no\.?|number)?\s*[:#-]?\s*[A-Z0-9/_-]{6,}\b/gi, "").trim();
  if (s === s.toUpperCase()) s = s.toLowerCase().replace(/(^|\.\s+)\w/g, (c) => c.toUpperCase());
  return s.replace(/^[-–:,\s]+|[-–:,\s]+$/g, "");
}

// Short emails get answers: a personal line about them, one line on why we fit, one clear ask and the
// chat button (about 60–80 words). The AI writes the two personal lines when it is connected.
export function firstEmail(ctx: Ctx, personal?: Personal | string | null): Mail {
  // older callers pass just an opening line
  const p: Personal = typeof personal === "string" ? { opening: personal } : personal ?? null;
  const opening = p?.opening?.trim() || null;
  const why = p?.why?.trim() || pitchLine(ctx);
  const cta = chatCta(ctx);
  if (isTender(ctx.opp) && !isProspect(ctx)) {
    const title = short(cleanTitle(ctx.opp.title ?? ""), 80);
    return {
      subject: short(`Participation: ${title}`, 70),
      paragraphs: [
        greeting(ctx),
        opening || `We would like to participate in your tender for “${title}”.`,
        why,
        "Could you share the tender documents and the submission process? We're happy to clarify anything technical before the bid.",
      ],
      cta,
    };
  }
  if (isProspect(ctx)) {
    const org = orgName(ctx);
    return {
      subject: short(`${offerName(ctx)} for ${org}`, 60),
      paragraphs: [
        greeting(ctx),
        opening || `I'm reaching out because ${org} could benefit from ${offerName(ctx)}.`,
        why,
        "Would a quick 10-minute call be useful? Just reply, or tap the button below to ask our assistant anything and pick a time.",
      ],
      cta,
    };
  }
  const title = short(cleanTitle(ctx.opp.title ?? ""), 80);
  const where = host(ctx.opp.url);
  return {
    subject: short(`Re: ${title}`, 70),
    paragraphs: [
      greeting(ctx),
      opening || `I saw your requirement for “${title}”${where ? ` on ${where}` : ""}, and this is exactly what we do.`,
      why,
      "Would a quick 10-minute call help? Just reply, or tap the button below to ask our assistant anything and pick a time.",
    ],
    cta,
  };
}

// Follow-ups: short, each with a different reason to reply; the last one closes politely.
export function followupEmail(ctx: Ctx, n: number): Mail {
  const about = isProspect(ctx) ? `${offerName(ctx)} for ${orgName(ctx)}` : `“${short(cleanTitle(ctx.opp.title ?? ""), 70)}”`;
  const cta = chatCta(ctx);
  const paragraphs = n <= 1
    ? [greeting(ctx), `Just following up on my note about ${about}. Is this still on your list? A one-line reply either way helps.`]
    : n === 2
    ? [greeting(ctx), `In case it helps: ${pitchLine(ctx)}`, "If someone else in your team handles this, could you point me to them?"]
    : [greeting(ctx), `I won't keep writing about ${about}, so this is my last note.`, "If it comes up again, just reply and we'll pick it up from there."];
  return { subject: "", paragraphs, cta: n >= 3 ? null : cta };
}


// The AI writes only the personal opening line of the first email; the rest is fixed text.
export function openingPrompt(ctx: Ctx): ChatMsg[] {
  if (isProspect(ctx)) {
    return [
      {
        role: "system",
        content:
          `You write the first sentence of a polite, personal B2B introduction email from ${company(ctx)} to an organisation that has NOT asked for anything. ` +
          "One or two sentences, max 45 words, plain text, no greeting, no signature, no links, no prices, no promises, no flattery. " +
          "Mention something specific about the organisation from its description and connect it to our offering.",
      },
      {
        role: "user",
        content: `Organisation: ${orgName(ctx)}\nAbout them (from their website): ${short(String(ctx.opp.summary ?? ""), 500)}\n` +
          `Our offering: ${offerName(ctx)} — ${short(String(ctx.offering?.description ?? ""), 200)}`,
      },
    ];
  }
  return [
    {
      role: "system",
      content:
        `You write the first sentence of a polite B2B sales email from ${company(ctx)}. ` +
        "One or two sentences, max 45 words, plain text, no greeting, no signature, no links, no prices, no promises. " +
        "Refer to their requirement specifically and say why we are reaching out.",
    },
    {
      role: "user",
      content: `Their requirement: ${ctx.opp.title}\nDetails: ${short(String(ctx.opp.summary ?? ""), 600)}\n` +
        `Our matching offering: ${offerName(ctx)}`,
    },
  ];
}

export function cleanOpening(s: string | null | undefined): string | null {
  const t = String(s ?? "").replace(/\s+/g, " ").replace(/^["']|["']$/g, "").trim();
  if (t.length < 20 || t.length > 400) return null;
  if (/https?:\/\/|www\.|₹|\brs\.?\s?\d|\binr\b|\$\s?\d|^(hi|hello|dear)\b/i.test(t)) return null;
  return t;
}

// Before a first email the AI acts as sales manager: is this a real BUYER for us? Then it writes two short lines.
// A "no" (a competitor, a seller of the same thing, a job post, news, a portal, an unrelated business) means
// no email: fewer, better-aimed emails get far more replies and keep the sending domain out of spam.
export function personalPrompt(ctx: Ctx): ChatMsg[] {
  const s = ctx.settings ?? {};
  const off = ctx.offering ?? {};
  const them = [
    `Organisation: ${orgName(ctx)}`,
    `${isProspect(ctx) ? "What they do (from their website)" : isTender(ctx.opp) ? "Their tender" : "What they asked for"}: ${ctx.opp.title}`,
    ctx.opp.summary ? `Details: ${short(String(ctx.opp.summary), 900)}` : "",
    ctx.opp.url ? `Found at: ${ctx.opp.url}` : "",
    ctx.opp.contactName ? `Contact person: ${ctx.opp.contactName}` : "",
  ].filter(Boolean).join("\n");
  const us = [
    `Company: ${company(ctx)}${s.about ? ` — ${short(String(s.about), 300)}` : ""}`,
    `Matching offering: ${off.name ?? "our solutions"}${off.description ? ` — ${short(String(off.description), 300)}` : ""}`,
    off.target_customers ? `Who buys it: ${short(String(off.target_customers), 200)}` : "",
    off.use_cases ? `Use cases: ${short(String(off.use_cases), 200)}` : "",
  ].filter(Boolean).join("\n");
  return [
    {
      role: "system",
      content: [
        `You are the sales manager of ${company(ctx)}. First decide if this organisation is a real potential BUYER of our offering, then write two short lines for our first email to them.`,
        "\"buyer\": true only if they would plausibly pay for our offering themselves. false for: a competitor or a seller of the same thing, a job or career post, a news article, a directory, portal or marketplace listing, or a business with no realistic use for it.",
        "\"fit\": 0-100, how likely they need it now. \"reason\": one short sentence why.",
        "\"opening\": one sentence (max 25 words) about THEM: their specific need, project or work, from the facts given.",
        "\"why\": one sentence (max 25 words) on the concrete result our offering gives them, using only facts about us.",
        "Rules: plain, warm, professional English (Hindi only if their text is in Hindi); no greeting, no signature, no links, no prices, no numbers that are not in the facts, no promises, no flattery, no invented clients or awards.",
        'Answer ONLY with JSON: {"buyer":true,"fit":0,"reason":"...","opening":"...","why":"..."}',
      ].join("\n"),
    },
    { role: "user", content: `ABOUT THEM\n${them}\n\nABOUT US\n${us}` },
  ];
}


const FLATTERY = /\b(best|leading|world-?class|premier|number one|no\.? ?1|unmatched|top-notch|cutting-edge|amazing|great work|impressive)\b/i;

/** Keeps only safe personal lines (each checked like the opening line, plus no flattery), and the buyer verdict. */
export function cleanPersonal(raw: any): { opening: string | null; why: string | null; buyer: boolean | null; fit: number | null; reason: string | null } {
  if (!raw || typeof raw !== "object") return { opening: null, why: null, buyer: null, fit: null, reason: null };
  const one = (v: unknown, max: number) => {
    const t = cleanOpening(String(v ?? ""));
    return t && t.split(/\s+/).length <= max && !FLATTERY.test(t) ? t : null;
  };
  const fit = raw.fit === null || raw.fit === undefined || raw.fit === "" ? NaN : Number(raw.fit);
  const buyer = raw.buyer === true || raw.buyer === "true" ? true : raw.buyer === false || raw.buyer === "false" ? false : null;
  return {
    opening: one(raw.opening, 35),
    why: one(raw.why, 35),
    buyer,
    fit: Number.isFinite(fit) ? Math.max(0, Math.min(100, Math.round(fit))) : null,
    reason: String(raw.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || null,
  };
}

/** The AI's verdict: email this one? No verdict (no AI connected, bad answer) → yes; the match % already decided. */
export function worthEmailing(p: Personal, minFit = 40): { ok: boolean; why: string } {
  if (minFit <= 0 || !p || p.buyer === null || p.buyer === undefined) return { ok: true, why: "" }; // 0 = check off
  if (p.buyer === false) return { ok: false, why: `Not a likely buyer${p.reason ? `: ${p.reason}` : ""}` };
  if (typeof p.fit === "number" && p.fit < minFit) return { ok: false, why: `Weak fit (${p.fit}%)${p.reason ? `: ${p.reason}` : ""}` };
  return { ok: true, why: "" };
}

// Addresses that never reach a buyer: system and department inboxes, and the portal or site the requirement was on.
const SYSTEM_INBOX = /^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounces?|unsubscribe)([._+-].*)?$/i;
const DEPT_INBOX = /^(webmaster|hostmaster|abuse|privacy|gdpr|dpo|newsletters?|press|media|jobs?|careers?|hr|recruit(ment|ing|er)?|hiring|resumes?|cv|billing|invoices?|payments?|accounts?payable|legal|compliance|security|grievance|rti|complaints?)([._+-].*)?$/i;
const PORTALS = /(^|\.)(gem\.gov\.in|eprocure\.gov\.in|cppp\.gov\.in|nprocure\.com|tenderwizard\.com|tendertiger\.com|tenderdetail\.com|tender247\.com|bidassist\.com|indiamart\.com|justdial\.com|tradeindia\.com|sulekha\.com|freelancer\.(com|in)|upwork\.com|fiverr\.com|guru\.com|naukri\.com|indeed\.(com|co\.in)|linkedin\.com|shiksha\.com|collegedunia\.com)$/i;

/** Why this address can't reach the buyer, or null when it looks like a real person or team at the buyer. */
export function contactProblem(email: string, opp: { url?: string | null; kind?: string | null }): string | null {
  const e = String(email ?? "").trim().toLowerCase();
  const at = e.lastIndexOf("@");
  const local = at > 0 ? e.slice(0, at) : "";
  const domain = at > 0 ? e.slice(at + 1) : "";
  if (!local || !domain) return "Not an email address";
  if (SYSTEM_INBOX.test(local)) return `${e} is an automatic (no-reply) inbox`;
  if (DEPT_INBOX.test(local)) return `${e} is a department inbox (${local.split(/[._+-]/)[0]}), not a buyer`;
  if (PORTALS.test(domain)) return `${e} belongs to ${domain} (a portal), not to the buyer`;
  if (opp?.kind !== "prospect") {
    let site = "";
    try { site = new URL(String(opp?.url ?? "")).hostname.replace(/^www\./, "").toLowerCase(); } catch { /* no address */ }
    if (site && PORTALS.test(site) && (domain === site || domain.endsWith(`.${site}`))) return `${e} belongs to ${site}, where it was posted, not to the buyer`;
  }
  return null;
}

// ───────────── Understanding a reply with simple rules ─────────────
const AUTO = /\b(out of (the )?office|automatic reply|auto ?reply|autoreply|on leave|away from (the )?office|vacation|annual leave|currently unavailable|will be back on)\b/;
const BOUNCE = /\b(delivery status notification|undeliverable|mail delivery (failed|subsystem)|address not found|user unknown|mailbox unavailable|recipient address rejected)\b/;
const UNSUB = /\b(unsubscribe|remove me|stop emailing|stop sending|do not (contact|email)|don't (contact|email)|dont (contact|email)|mark(ed)? (as|this as) spam)\b/;
// "not now" is not "no": the bot checks back later instead of closing the door
const LATER =
  /\b(not (right )?now|not at (the|this) moment|not at present|maybe later|later on|some ?time later|next (week|month|quarter|year|session|financial year)|after (the )?(exams?|diwali|holidays?|vacation|budget|elections?|march|april)|in (january|february|march|april|may|june|july|august|september|october|november|december)|budget (is )?not (yet )?(approved|sanctioned|available)|no budget (right now|this year|at the moment)|get back to you later|contact (us|me) later|abhi nahi|baad mein|baad me)\b/;
const NOT_INT =
  /\b(not interested|no thanks|no thank you|not required|no requirement|not looking|we are not looking|already (have|hired|awarded|selected|finali[sz]ed|closed)|has been (awarded|closed|filled)|position (is )?filled|tender (is )?closed|nahi chahiye|interest nahi|zarurat nahi)\b/;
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
  if (has(t, LATER)) return { intent: "later", slotIndex: null };
  if (has(t, NOT_INT)) return { intent: "not_interested", slotIndex: null };
  const slot = pickSlot(textIn, offeredSlots);
  if (slot !== null) return { intent: "book", slotIndex: slot };
  if (has(t, INTEREST) || has(t, TIME)) return { intent: "interested", slotIndex: null };
  if (has(t, QUESTION)) return { intent: "question", slotIndex: null };
  return { intent: "other", slotIndex: null };
}

/** What the client gets while the bot waits for the owner. */
export function holdingReply(_ctx: Ctx): string {
  return "Thank you, that's a good question. Let me confirm the details with our team, and I'll get back to you today.";
}

// Reply text used when there is no AI (and as the fallback when the AI's answer isn't safe). No signature.
export function ruleReply(intent: Intent, ctx: Ctx, opts: { slot?: Slot | null; requestedTime?: string | null; phone?: string | null } = {}): string {
  const phoneAsk = ctx.phoneKnown || opts.phone ? "" : "\n\nCould you also share the best phone number to reach you?";
  switch (intent) {
    case "book":
      return `Thank you! Your call is confirmed for ${opts.slot?.label} (India time). ` +
        `We'll call you${opts.phone ? ` on ${opts.phone}` : ""} at that time.${phoneAsk}\n\nIf anything changes, just reply to this email.`;
    case "interested":
      if (opts.requestedTime) {
        return `Thank you! I've noted "${opts.requestedTime}" for a call and will confirm the exact time shortly.${phoneAsk}`;
      }
      if (!ctx.slots.length) return `Thank you for your reply! I'll get back to you shortly with a time for a short call.${phoneAsk}`;
      return `Thank you for your reply! Happy to set up a short 15-minute call. Which of these times suits you (India time)? Just reply with 1, 2 or 3:\n\n${slotList(ctx.slots)}\n\nIf none of these work, reply with a time that does.${phoneAsk}`;
    case "later":
      return "Thank you for letting me know. I'll get back in touch then, and if anything changes before that, just reply to this email. When would be a good time to check back?";
    case "not_interested":
      return "Understood, thank you for letting me know. I won't contact you about this again. All the best!";
    case "question":
    case "ask_owner":
    case "other":
      return holdingReply(ctx);
    default:
      return "";
  }
}

// ───────────── The AI prompt for a reply ─────────────
export function replyPrompt(ctx: Ctx, newReply: string): ChatMsg[] {
  const s = ctx.settings ?? {};
  const offerings = ctx.offerings.slice(0, 12).map((o) =>
    `- ${o.name}${o.category ? ` (${o.category})` : ""}: ${short(String(o.description ?? ""), 300)}` +
    `${o.use_cases ? ` Uses: ${short(String(o.use_cases), 200)}.` : ""}${o.price_range ? ` Price: ${o.price_range}.` : ""}${o.link ? ` Brochure/details link: ${o.link}` : ""}`
  ).join("\n");
  const faqs = ctx.faqs.slice(0, 40).map((f) => `Q: ${f.question}\nA: ${short(String(f.answer ?? ""), 300)}`).join("\n");
  const facts = (ctx.ownerFacts ?? []).slice(-15).map((f) => `- ${short(String(f), 500)}`).join("\n");
  const signer = s.signer_name || s.bot_signature || "the sales team";
  const today = new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const system = [
    `You are ${signer}${s.signer_title ? `, ${s.signer_title}` : ""} at ${s.company_name || "our company"}, writing email replies to a potential client. You hold the whole conversation yourself.`,
    `About the company: ${s.about ?? ""}`,
    `Tone: ${s.tone ?? "Warm, professional and concise. Sound like a helpful sales consultant, not a robot."}`,
    `Today is ${today} (India time).`,
    "",
    "OUR OFFERINGS:",
    offerings || "- (none listed)",
    faqs ? `\nFAQS:\n${faqs}` : "",
    facts ? `\nFACTS CONFIRMED BY OUR TEAM FOR THIS CLIENT (you may use these exactly):\n${facts}` : "",
    "",
    isProspect(ctx)
      ? `WE INTRODUCED OURSELVES TO: ${orgName(ctx)} (they did not post a requirement), offering ${offerName(ctx)}.`
      : `THE REQUIREMENT WE CONTACTED THEM ABOUT: ${ctx.opp.title}${ctx.opp.summary ? ` — ${short(String(ctx.opp.summary), 400)}` : ""}`,
    "",
    "YOUR GOAL: answer them helpfully and book a short 15-minute call with our team.",
    ctx.slots.length ? `FREE CALL TIMES (India time) you may offer, by number:\n${slotList(ctx.slots)}` : "There are no free call times right now: say you'll confirm a time shortly.",
    `Do we already have their phone number? ${ctx.phoneKnown ? "yes" : "no — politely ask for it once"}.`,
    "",
    "RULES:",
    "- Only use facts from OUR OFFERINGS, FAQS and FACTS CONFIRMED BY OUR TEAM. Never invent prices, discounts, delivery dates, client names, certifications or promises.",
    "- When they ask for details, a brochure, a catalogue or a presentation, share the offering's Brochure/details link exactly as written (if it has one). Never write any other link.",
    "- If they ask something those facts don't answer (an exact price for their case, custom specs, a discount, legal or payment terms, documents), set intent \"ask_owner\", put their exact question in \"question_for_team\", and reply with one short line saying you'll confirm with the team and get back today. Do not guess.",
    "- If they say not now / later / next month / after some event, set intent \"later\", thank them, and ask when to check back. Put the date or period they mention in requested_time.",
    "- If they clearly picked one of the free times, set intent \"book\" and slot to its number (1-3).",
    "- If they propose their own time, set intent \"interested\", put their words in requested_time and the exact time as ISO 8601 with +05:30 in requested_iso (null if unclear).",
    "- If they say no / not interested / already done, set intent \"not_interested\" and thank them briefly.",
    "- Keep the reply under 120 words, plain text, no markdown, no links. You may open with a short greeting. Do NOT add a signature (it is added for you).",
    "- Reply in the same language the client used: English, Hindi (Devanagari) or Hinglish (Hindi in English letters).",
    "",
    'Answer ONLY with JSON: {"intent":"book|interested|question|ask_owner|later|not_interested|other","reply":"email text","slot":null,"requested_time":null,"requested_iso":null,"question_for_team":null,"name":null,"phone":null,"organization":null,"summary":"one line for our team"}',
  ].filter((x) => x !== "").join("\n");

  const msgs: ChatMsg[] = [{ role: "system", content: system }];
  for (const m of ctx.history.slice(-12)) {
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
    ...ctx.offerings.map((o) => `${o.price_range ?? ""} ${o.description ?? ""} ${o.link ?? ""}`),
    ...ctx.faqs.map((f) => f.answer ?? ""),
    ...(ctx.ownerFacts ?? []),
  ].join(" ").toLowerCase();
  const MONEY = /(₹|rs\.?|inr|\$|usd)\s?[\d,.]+|[\d,.]+\s?(lakh|lac|crore|k\b)/gi;
  const digitsOf = (m: string) => m.replace(/[^\d]/g, "");
  const knownAmounts = new Set((known.match(MONEY) ?? []).map(digitsOf));
  for (const m of r.match(MONEY) ?? []) {
    const digits = digitsOf(m);
    if (digits && !knownAmounts.has(digits)) return false;
  }
  const site = String(ctx.settings?.website ?? "").replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  const links = r.match(/https?:\/\/[^\s)]+|www\.[^\s)]+/gi) ?? [];
  const knownLink = (l: string) => {
    const clean = l.replace(/[.,;:!?)]+$/, "").toLowerCase();
    return clean.length > 12 && known.includes(clean);
  };
  if (links.some((l) => !(site && l.toLowerCase().includes(site)) && !ctx.bookingLink.startsWith(l.replace(/[.,]$/, "")) && !knownLink(l))) return false;
  return true;
}

const ALLOWED: Intent[] = ["book", "interested", "question", "ask_owner", "later", "not_interested", "other"];

// "2026-12-07T16:00:00+05:30" → "2026-12-07T10:30:00.000Z"; anything unclear → null
function isoOrNull(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v.trim())) return null;
  const t = new Date(v.trim()).getTime();
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

// Final decision: rules first for the safety cases, the AI for everything else.
export function decide(newReplyRaw: string, subject: string, ctx: Ctx, aiRaw: any | null): Decision {
  const text = newPartOfReply(newReplyRaw) || String(newReplyRaw ?? "").slice(0, 4000);
  const rule = ruleIntent(text, subject, ctx.slots);
  const phone = extractPhone(text);
  const base = { name: null, phone, organization: null, requestedTime: null as string | null, requestedIso: null as string | null };

  // these never go to the AI
  if (["bounce", "auto_reply", "unsubscribe"].includes(rule.intent)) {
    return { ...base, intent: rule.intent, slotIndex: null, reply: "", summary: rule.intent.replace("_", " "), by: "rules" };
  }

  if (aiRaw && typeof aiRaw === "object") {
    const rawIntent = aiRaw.intent === "human" ? "ask_owner" : aiRaw.intent;
    let intent = (ALLOWED.includes(rawIntent) ? rawIntent : "other") as Intent;
    let slotIndex: number | null = null;
    if (intent === "book") {
      const n = Number(aiRaw.slot);
      slotIndex = Number.isInteger(n) && n >= 1 && n <= ctx.slots.length ? n - 1 : rule.slotIndex;
      if (slotIndex === null) intent = "interested";
    }
    // the words "not interested" / "later" are clear enough to trust over an unsure AI
    if ((rule.intent === "not_interested" || rule.intent === "later") && (intent === "other" || intent === "question")) intent = rule.intent;
    const aiPhone = extractPhone(String(aiRaw.phone ?? ""));
    const d: Decision = {
      intent,
      slotIndex,
      requestedTime: typeof aiRaw.requested_time === "string" && aiRaw.requested_time.trim() ? aiRaw.requested_time.trim().slice(0, 120) : null,
      requestedIso: isoOrNull(aiRaw.requested_iso),
      name: typeof aiRaw.name === "string" && aiRaw.name.trim().length > 1 ? aiRaw.name.trim().slice(0, 80) : null,
      phone: phone ?? aiPhone,
      organization: typeof aiRaw.organization === "string" && aiRaw.organization.trim().length > 1 ? aiRaw.organization.trim().slice(0, 150) : null,
      summary: String(aiRaw.question_for_team || aiRaw.summary || "").slice(0, 300),
      reply: String(aiRaw.reply ?? "").trim(),
      by: "ai",
    };
    if (d.intent === "ask_owner") {
      d.reply = safeAiReply(d.reply, ctx) && d.reply.length < 400 ? d.reply : holdingReply(ctx);
      return d;
    }
    if (!safeAiReply(d.reply, ctx)) {
      // unsafe or empty AI text: a question the AI couldn't answer safely goes to the owner
      if (d.intent === "question" || d.intent === "other") {
        d.intent = "ask_owner";
        d.reply = holdingReply(ctx);
        d.summary = d.summary || short(text.replace(/\s+/g, " "), 200);
      } else {
        d.reply = ruleReply(d.intent, ctx, { slot: d.slotIndex !== null ? ctx.slots[d.slotIndex] : null, requestedTime: d.requestedTime, phone: d.phone });
      }
      d.by = "rules";
    }
    return d;
  }

  // no AI: simple rules. Questions and anything unclear go to the owner (the bot sends a holding reply).
  let intent = rule.intent;
  if (intent === "question" || intent === "other") intent = "ask_owner";
  const requestedTime = (intent === "interested" && TIME.test(norm(text)) && rule.slotIndex === null) || intent === "later"
    ? short(text.replace(/\s+/g, " ").trim(), 120)
    : null;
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

/** The bot turns the owner's private answer into a reply to the client (AI prompt). */
export function ownerAnswerPrompt(ctx: Ctx, question: string, answer: string): ChatMsg[] {
  const s = ctx.settings ?? {};
  return [
    {
      role: "system",
      content: [
        `You are ${s.signer_name || s.bot_signature || "the sales team"} at ${s.company_name || "our company"}. A client asked a question; our team has given you the answer.`,
        "Write the email reply to the client using ONLY the team's answer. Keep every number, date and condition exactly as given. Do not add facts.",
        "Under 120 words, plain text, no markdown, no signature. Same language as the client's question. End by moving towards a short call if it fits naturally.",
      ].join("\n"),
    },
    ...ctx.history.slice(-6).map((m) => ({ role: (m.role === "visitor" ? "user" : "assistant") as "user" | "assistant", content: short(String(m.content ?? ""), 1200) })),
    { role: "user", content: `CLIENT'S QUESTION: ${question}\n\nOUR TEAM'S ANSWER: ${answer}\n\nWrite the reply.` },
  ];
}
