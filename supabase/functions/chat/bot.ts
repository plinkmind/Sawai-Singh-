// PlinkMind built-in sales bot — no paid AI, no API key.
// Pure logic: takes the visitor's message + current state + knowledge, returns replies and lead updates.
// index.ts does all the database work.

// deno-lint-ignore-file no-explicit-any

export type Reply = { content: string; options?: string[] };

export type BotState = {
  step?: "menu" | "ask_name" | "ask_contact" | "ask_org" | "ask_time";
  slots?: Slot[]; // call times offered at ask_time
  phone_asked?: boolean;
  goal?: "demo" | "event" | "callback";
  offering_id?: string;
  event_id?: string;
  org_asked?: boolean;
  fails?: number;
};

export type Slot = { label: string; iso: string };

export type Knowledge = {
  settings: any;
  slots?: Slot[]; // next free call times (India time), computed by index.ts
  offerings: any[];
  events: any[]; // upcoming, active, sorted by start_at
  faqs: any[];
};

export type TurnResult = {
  replies: Reply[];
  state: BotState;
  leadPatch: Record<string, unknown>; // fields to save on the lead (empty = nothing to save)
  handoff: boolean; // true = hand the chat to a human
  unknown?: boolean; // the bot didn't understand (index.ts may ask the AI model instead)
  booking?: { iso: string | null; label: string; kind: "demo" | "callback" }; // a call to save + alert the team
};

// ───────────── Buttons ─────────────
export const BTN = {
  demo: "📅 Book a demo",
  events: "🎟️ Upcoming events",
  call: "📞 Book a call",
  other: "🕐 Another time",
  human: "🙋 Talk to our team",
  all: "🔎 See all solutions",
  skip: "Skip",
};
const JOIN = "Join: ";

// ───────────── Text helpers ─────────────
const STOP = new Set(
  ("a an the and or but if of to in on at for with from by is are was were be been am i you we they he she it this that these " +
    "those my your our their me us do does did have has had can could would should will shall may might want need looking " +
    "about please tell know more info information details what which who whom how when where why any some there here also " +
    "just like get give show hai hain kya ka ki ke ko se mein me mujhe hum aap chahiye bhi nahi nhi").split(" "),
);

export const norm = (s: string) =>
  (s ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}₹@.+\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const tokens = (s: string) => norm(s).split(/[\s.,-]+/).filter((w) => w.length >= 2 && !STOP.has(w));

const has = (text: string, words: string[]) => {
  const t = ` ${norm(text)} `;
  return words.some((w) => t.includes(w.includes(" ") ? ` ${w} ` : ` ${w} `) || (w.length > 4 && t.includes(w)));
};

const sameButton = (a: string, b: string) => norm(a) === norm(b);

export function extractContact(text: string): { phone?: string; email?: string } {
  const out: { phone?: string; email?: string } = {};
  const email = text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
  if (email) out.email = email[0].toLowerCase();
  const phone = text.replace(/[()]/g, "").match(/\+?\d[\d\s-]{8,15}\d/);
  if (phone) {
    const digits = phone[0].replace(/[^\d+]/g, "");
    const n = digits.replace(/\D/g, "").length;
    if (n >= 10 && n <= 13) out.phone = digits;
  }
  return out;
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

// ───────────── Intents ─────────────
const WORDS = {
  greet: ["hi", "hii", "hiii", "hello", "hey", "namaste", "namaskar", "good morning", "good afternoon", "good evening", "hola"],
  menu: ["menu", "start", "start over", "restart", "options", "main menu", "all solutions", "solutions", "services", "offerings", "what do you do", "products"],
  human: ["human", "person", "agent", "executive", "representative", "real person", "talk to", "speak to", "speak with", "talk with", "your team", "sales team", "manager", "baat karni", "baat karna"],
  call: ["call", "call me", "callback", "call back", "phone call", "give me a call", "book a call", "schedule a call", "contact me", "reach me", "call karo", "call kar"],
  events: ["event", "events", "expo", "exhibition", "webinar", "workshop", "seminar", "summit", "conference", "fair", "meetup", "karyakram"],
  demo: ["demo", "trial", "meeting", "appointment", "presentation", "book", "schedule", "see it", "try it", "visit"],
  price: ["price", "prices", "pricing", "cost", "costs", "rate", "rates", "charges", "charge", "budget", "quote", "quotation", "fees", "fee", "kitna", "kitne", "kimat", "keemat", "paisa", "₹", "rs", "inr"],
  thanks: ["thanks", "thank you", "thankyou", "thx", "dhanyavad", "shukriya", "ok thanks", "great", "awesome"],
  bye: ["bye", "goodbye", "see you", "that's all", "thats all", "nothing else"],
  skip: ["skip", "no", "nahi", "later", "not now", "na", "-"],
};

// extra words that point to an offering, keyed by words found in its category or name
const SYNONYMS: Record<string, string[]> = {
  education: ["school", "schools", "college", "colleges", "student", "students", "teacher", "teachers", "class", "classroom", "learning", "training", "university", "coaching", "institute", "lab", "labs", "padhai", "edtech", "stem"],
  health: ["hospital", "hospitals", "doctor", "doctors", "medical", "clinic", "patient", "patients", "health", "healthcare", "nursing", "therapy", "rehab", "surgery", "pharma"],
  "real estate": ["property", "properties", "flat", "flats", "builder", "builders", "developer", "apartment", "villa", "plot", "house", "home", "homes", "realty", "realtor", "360", "walkthrough", "ghar", "society", "showhome", "show home"],
  drone: ["drone", "drones", "aerial", "survey", "uav", "inspection", "mapping", "aerial shoot", "fpv"],
  "vr/xr": ["vr", "ar", "xr", "mr", "metaverse", "virtual reality", "augmented", "campaign", "packaging", "marketing", "brand", "brands", "immersive", "headset", "quest", "advertising"],
};

function synonymsFor(o: any): string[] {
  const key = norm(`${o.category ?? ""} ${o.name ?? ""}`);
  const out: string[] = [];
  for (const [k, words] of Object.entries(SYNONYMS)) {
    const probe = k === "vr/xr" ? ["vr", "xr"] : k.split(" ");
    if (probe.every((p) => key.includes(p))) out.push(...words);
  }
  return out;
}

export function matchOffering(text: string, offerings: any[]): any | null {
  const t = tokens(text);
  const tset = new Set(t);
  const full = ` ${norm(text)} `;
  let best: any = null;
  let bestScore = 0;
  for (const o of offerings) {
    let score = 0;
    const strong = new Set(tokens(`${o.name} ${o.category ?? ""}`));
    const weak = new Set(tokens(`${o.description ?? ""} ${o.use_cases ?? ""} ${o.target_customers ?? ""}`).filter((w) => w.length >= 4));
    for (const w of tset) {
      if (strong.has(w)) score += 3;
      else if (weak.has(w)) score += 1;
    }
    for (const s of synonymsFor(o)) {
      if (s.includes(" ") ? full.includes(` ${s} `) : tset.has(s)) score += 2;
    }
    if (score > bestScore) {
      best = o;
      bestScore = score;
    }
  }
  return bestScore >= 2 ? best : null;
}

export function matchFaq(text: string, faqs: any[]): { faq: any; strength: number } | null {
  const t = new Set(tokens(text));
  if (!t.size) return null;
  let best: any = null;
  let bestRatio = 0;
  for (const f of faqs) {
    const q = [...new Set(tokens(f.question))];
    if (!q.length) continue;
    const hits = q.filter((w) => t.has(w)).length;
    const ratio = hits / q.length;
    if (hits >= Math.min(2, q.length) && ratio > bestRatio) {
      best = f;
      bestRatio = ratio;
    }
  }
  return best ? { faq: best, strength: bestRatio } : null;
}

// ───────────── Reply builders ─────────────
export function menuOptions(k: Knowledge) {
  return [...k.offerings.slice(0, 6).map((o) => o.name), BTN.events, BTN.human];
}

export function greetingReply(k: Knowledge): Reply {
  return {
    content:
      k.settings?.greeting ||
      `Hi! 👋 Welcome to ${k.settings?.company_name ?? "our company"}. What are you interested in? Pick an option or type your question.`,
    options: menuOptions(k),
  };
}

function offeringReply(o: any, k: Knowledge): Reply {
  const lines = [o.name, o.description].filter(Boolean);
  if (o.target_customers) lines.push(`Great for: ${o.target_customers}`);
  if (o.use_cases) lines.push(`Popular uses: ${o.use_cases}`);
  if (o.price_range) lines.push(`Price range: ${o.price_range}`);
  if (o.link) lines.push(`More details: ${o.link}`);
  lines.push("Would you like to see it live?");
  const related = k.events.some((e) => (e.offering_ids ?? []).includes(o.id));
  return { content: lines.join("\n\n"), options: [BTN.demo, ...(related || k.events.length ? [BTN.events] : []), BTN.call, BTN.all] };
}

function eventsReply(k: Knowledge, offeringId?: string): Reply {
  if (!k.events.length) {
    return {
      content: "We don't have a public event scheduled right now, but we can arrange a private demo for you.",
      options: [BTN.demo, BTN.call, BTN.all],
    };
  }
  const related = offeringId ? k.events.filter((e) => (e.offering_ids ?? []).includes(offeringId)) : [];
  const list = (related.length ? related : k.events).slice(0, 3);
  const body = list
    .map((e) =>
      [
        `• ${e.title}`,
        `  ${fmtDate(e.start_at)}${e.venue || e.city ? ` · ${[e.venue, e.city].filter(Boolean).join(", ")}` : ""}`,
        e.description ? `  ${e.description}` : "",
        e.registration_link ? `  Register: ${e.registration_link}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
  return {
    content: `Here ${list.length === 1 ? "is our upcoming event" : "are our upcoming events"}:\n\n${body}\n\nWant us to reserve a spot for you?`,
    options: [...list.map((e) => `${JOIN}${e.title}`), BTN.demo, BTN.all],
  };
}

function cleanName(text: string) {
  return text
    .replace(/^(hi|hello|hey)[,!\s]+/i, "")
    .replace(/^(my name is|my name's|name is|i am|i'm|im|this is|it's|its|mera naam|main)\s+/i, "")
    .replace(/\s+(hai|hoon|hu|here)\.?$/i, "")
    .replace(/[^\p{L}\s.'-]/gu, "")
    .trim()
    .slice(0, 60);
}

// ───────────── Lead scoring ─────────────
export function computeScore(lead: any): number {
  let s = 0;
  if (lead?.offering_id || lead?.interest) s += 20;
  if (lead?.name) s += 10;
  if (lead?.phone || lead?.email) s += 30;
  if (lead?.organization) s += 10;
  if (lead?.event_id) s += 10;
  if (lead?.stage === "demo_booked") s += 20;
  return Math.min(100, s);
}

// ───────────── Collecting details for a goal ─────────────
function nextCollect(state: BotState, lead: any, k: Knowledge): { reply: Reply; state: BotState; patch: Record<string, unknown> } {
  if (!lead?.name) {
    return {
      reply: { content: state.goal === "callback" ? "Sure! May I have your name?" : "Great! May I have your name?" },
      state: { ...state, step: "ask_name" },
      patch: {},
    };
  }
  const needsPhone = state.goal === "demo" || state.goal === "callback";
  const first = lead.name.split(" ")[0];
  if (needsPhone ? !lead?.phone && !state.phone_asked : !lead?.phone && !lead?.email) {
    return {
      reply: needsPhone
        ? { content: `Thanks ${first}! What's the best phone number to call you on?`, options: lead?.email ? [BTN.skip] : undefined }
        : { content: `Thanks ${first}! What's the best phone number or email to reach you?` },
      state: { ...state, step: "ask_contact", phone_asked: needsPhone ? true : state.phone_asked },
      patch: {},
    };
  }
  if (!state.org_asked && !lead?.organization) {
    return {
      reply: { content: "Which organisation are you from, and which city? (e.g. ABC School, Jaipur)", options: [BTN.skip] },
      state: { ...state, step: "ask_org", org_asked: true },
      patch: {},
    };
  }
  return finishGoal(state, lead, k);
}

function finishGoal(state: BotState, lead: any, k: Knowledge): { reply: Reply; state: BotState; patch: Record<string, unknown> } {
  const phone = k.settings?.contact_phone ? ` You can also reach us at ${k.settings.contact_phone}.` : "";
  const after = { ...state, step: "menu" as const, goal: undefined };

  if (state.goal === "demo" || state.goal === "callback") {
    const slots = (k.slots ?? []).slice(0, 3);
    return {
      reply: {
        content: `When should we call you${state.goal === "demo" ? " to set up your demo" : ""}? Pick a time (India time) or type one:`,
        options: [...slots.map((x) => x.label), BTN.other],
      },
      state: { ...state, step: "ask_time", slots },
      patch: {},
    };
  }
  if (state.goal === "event") {
    const ev = k.events.find((e) => e.id === state.event_id);
    return {
      reply: {
        content: `You're on our list for ${ev?.title ?? "the event"}! 🎉 Our team will send you the details.${ev?.registration_link ? `\n\nPlease also complete registration here: ${ev.registration_link}` : ""}${phone}`,
        options: [BTN.demo, BTN.all],
      },
      state: after,
      patch: { stage: "qualified" },
    };
  }
  return {
    reply: { content: `Thank you! Our team will be in touch shortly.${phone}`, options: [BTN.events, BTN.all] },
    state: after,
    patch: { stage: "qualified" },
  };
}

// ───────────── Main turn ─────────────
export function botTurn(text: string, stateIn: BotState, lead: any, k: Knowledge): TurnResult {
  const state: BotState = { step: "menu", fails: 0, ...stateIn };
  const replies: Reply[] = [];
  const patch: Record<string, unknown> = {};
  const raw = text.trim();
  const t = norm(raw);

  // any phone/email the visitor types is saved, whatever step we're in
  const contact = extractContact(raw);
  if (contact.phone && !lead?.phone) patch.phone = contact.phone;
  if (contact.email && !lead?.email) patch.email = contact.email;
  const leadNow = { ...(lead ?? {}), ...patch };

  let booking: TurnResult["booking"];
  const done = (handoff = false): TurnResult => ({ replies, state, leadPatch: patch, handoff, booking });
  const apply = (r: { reply: Reply; state: BotState; patch: Record<string, unknown> }) => {
    replies.push(r.reply);
    Object.assign(state, r.state);
    Object.assign(patch, r.patch);
    Object.assign(leadNow, r.patch);
  };

  // ── Buttons and words that work from anywhere ──
  if (sameButton(raw, BTN.all) || (state.step === "menu" && has(t, WORDS.menu) && t.split(" ").length <= 4)) {
    Object.assign(state, { step: "menu", goal: undefined, fails: 0 });
    replies.push({ content: "Here's what we offer. Pick one to learn more:", options: menuOptions(k) });
    return done();
  }
  if (sameButton(raw, BTN.human) || (state.step === "menu" && has(t, WORDS.human))) {
    Object.assign(state, { step: "menu", goal: undefined });
    replies.push({
      content:
        (k.settings?.handoff_message || "I've asked a member of our team to join this chat. They will reply here shortly.") +
        (leadNow.phone || leadNow.email ? "" : "\n\nMeanwhile, please share your phone number in case we miss you here."),
    });
    return done(true);
  }

  // ── Answers to a question we asked ──
  if (state.step === "ask_name") {
    // a question instead of a name → leave the form and answer it
    if (raw.includes("?") || raw.split(/\s+/).length > 5) {
      return botTurn(text, { ...state, step: "menu", goal: undefined }, lead, k);
    }
    const name = cleanName(raw);
    if (name.length < 2 || contact.phone || contact.email) {
      if (contact.phone || contact.email) {
        // they gave contact instead of a name: keep it, still ask for the name
        replies.push({ content: "Got it, thanks! And your name, please?" });
        return done();
      }
      replies.push({ content: "Sorry, I didn't catch that. What's your name?" });
      return done();
    }
    patch.name = name;
    leadNow.name = name;
    apply(nextCollect(state, leadNow, k));
    return done();
  }

  if (state.step === "ask_contact") {
    const skipped = sameButton(raw, BTN.skip) && (leadNow.phone || leadNow.email);
    if (!contact.phone && !contact.email && !skipped) {
      if (raw.includes("?") || raw.split(/\s+/).length > 6) {
        return botTurn(text, { ...state, step: "menu", goal: undefined }, lead, k);
      }
      replies.push({ content: "Please share a valid phone number (with 10 digits) or an email address." });
      return done();
    }
    apply(nextCollect(state, leadNow, k));
    return done();
  }

  if (state.step === "ask_org") {
    if (!sameButton(raw, BTN.skip) && !has(t, WORDS.skip)) {
      const parts = raw.split(/,| from | in /i).map((s) => s.trim()).filter(Boolean);
      patch.organization = (parts.length > 1 ? parts.slice(0, -1).join(", ") : raw).slice(0, 200);
      if (parts.length > 1) patch.city = parts[parts.length - 1].slice(0, 80);
      Object.assign(leadNow, patch);
    }
    apply(finishGoal(state, leadNow, k));
    return done();
  }

  if (state.step === "ask_time") {
    if (sameButton(raw, BTN.other)) {
      replies.push({ content: 'No problem. Type a day and time that suits you, e.g. "Monday 4 pm".' });
      return done();
    }
    const slot = (state.slots ?? []).find((x) => sameButton(raw, x.label));
    // a question instead of a time → answer it
    if (!slot && (raw.includes("?") || raw.split(/\s+/).length > 8)) {
      return botTurn(text, { ...state, step: "menu", goal: undefined, slots: undefined }, lead, k);
    }
    const looksLikeTime =
      /\d/.test(raw) ||
      /\b(today|tomorrow|tmrw|kal|parso|morning|afternoon|evening|night|noon|am|pm|mon|tue|wed|thu|fri|sat|sun)/i.test(raw) ||
      /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|week|anytime|any time)\b/i.test(raw);
    if (!slot && !looksLikeTime) {
      replies.push({
        content: 'Please pick one of the times, or type a day and time, e.g. "Monday 4 pm".',
        options: [...(state.slots ?? []).map((x) => x.label), BTN.other],
      });
      return done();
    }
    const kind = state.goal === "demo" ? "demo" : "callback";
    const label = slot ? slot.label : raw.slice(0, 80);
    const urgent = k.settings?.contact_phone ? ` For anything urgent, call us at ${k.settings.contact_phone}.` : "";
    const onPhone = leadNow.phone ? ` on ${leadNow.phone}` : "";
    patch.stage = kind === "demo" ? "demo_booked" : "qualified";
    patch.notes_append = `${kind === "demo" ? "Demo call" : "Call"} ${slot ? "booked" : "requested"}: ${label}${slot ? " (India time)" : ""}`;
    booking = { iso: slot?.iso ?? null, label, kind };
    Object.assign(state, { step: "menu", goal: undefined, slots: undefined });
    replies.push({
      content: slot
        ? `Booked ✅ ${label} (India time). We'll call you${onPhone}.${urgent}`
        : `Thanks! ✅ We've noted "${label}". Our team will confirm the exact time with you${onPhone}.${urgent}`,
      options: [BTN.events, BTN.all],
    });
    return done();
  }

  // ── Menu step: work out what the visitor wants ──
  const offeringBtn = k.offerings.find((o) => sameButton(raw, o.name));
  const eventBtn = raw.startsWith(JOIN) ? k.events.find((e) => sameButton(raw.slice(JOIN.length), e.title)) : null;

  // long free-text messages are useful context for the sales team
  if (!offeringBtn && !eventBtn && raw.length > 25 && !Object.values(BTN).some((b) => sameButton(raw, b))) {
    patch.requirement_append = raw.slice(0, 500);
  }

  if (eventBtn) {
    state.goal = "event";
    state.event_id = eventBtn.id;
    patch.event_id = eventBtn.id;
    leadNow.event_id = eventBtn.id;
    apply(nextCollect(state, leadNow, k));
    return done();
  }

  if (sameButton(raw, BTN.call) || has(t, WORDS.call)) {
    const o = offeringBtn ?? matchOffering(raw, k.offerings);
    if (o) {
      state.offering_id = o.id;
      patch.offering_id = o.id;
      patch.interest = o.name;
    }
    state.goal = has(t, WORDS.demo) && !/\bcall\b/.test(t) ? "demo" : "callback";
    apply(nextCollect(state, leadNow, k));
    return done();
  }

  if (sameButton(raw, BTN.demo) || (has(t, WORDS.demo) && !has(t, WORDS.events))) {
    const o = offeringBtn ?? matchOffering(raw, k.offerings);
    if (o) {
      state.offering_id = o.id;
      patch.offering_id = o.id;
      patch.interest = o.name;
    }
    state.goal = "demo";
    apply(nextCollect(state, leadNow, k));
    return done();
  }

  if (sameButton(raw, BTN.events) || has(t, WORDS.events)) {
    state.fails = 0;
    replies.push(eventsReply(k, state.offering_id));
    return done();
  }

  if (offeringBtn) {
    state.offering_id = offeringBtn.id;
    state.fails = 0;
    patch.offering_id = offeringBtn.id;
    patch.interest = offeringBtn.name;
    replies.push(offeringReply(offeringBtn, k));
    return done();
  }

  const faq = matchFaq(raw, k.faqs);
  if (faq && faq.strength >= 0.6) {
    state.fails = 0;
    replies.push({ content: faq.faq.answer, options: [BTN.demo, BTN.all] });
    return done();
  }

  if (has(t, WORDS.price)) {
    const matched = matchOffering(raw, k.offerings);
    const o = matched ?? k.offerings.find((x) => x.id === state.offering_id);
    state.fails = 0;
    if (matched) {
      state.offering_id = matched.id;
      patch.offering_id = matched.id;
      patch.interest = matched.name;
    }
    if (o?.price_range) {
      replies.push({ content: `${o.name}: ${o.price_range}.\n\nThe final price depends on your requirements. Want a detailed quote?`, options: [BTN.call, BTN.demo] });
    } else {
      replies.push({
        content: `Pricing depends on your requirements${o ? ` for ${o.name}` : ""}, so our team prepares a custom quote. Shall we call you?`,
        options: [BTN.call, BTN.demo, BTN.all],
      });
    }
    return done();
  }

  const o = matchOffering(raw, k.offerings);
  if (o) {
    state.offering_id = o.id;
    state.fails = 0;
    patch.offering_id = o.id;
    patch.interest = o.name;
    replies.push(offeringReply(o, k));
    return done();
  }

  if (faq) {
    state.fails = 0;
    replies.push({ content: faq.faq.answer, options: [BTN.demo, BTN.all] });
    return done();
  }

  if (contact.phone || contact.email) {
    replies.push({ content: "Thank you, we've saved your contact details. Our team will get in touch. Anything else I can help with?", options: menuOptions(k) });
    return done();
  }

  if (has(t, WORDS.thanks) || has(t, WORDS.bye)) {
    replies.push({ content: "You're welcome! 😊 Feel free to message anytime.", options: [BTN.demo, BTN.all] });
    return done();
  }

  if (has(t, WORDS.greet)) {
    state.fails = 0;
    replies.push({ content: "Hello! 👋 What are you interested in?", options: menuOptions(k) });
    return done();
  }

  // ── Didn't understand ──
  const notUnderstood = (): TurnResult => ({ ...done(), unknown: true });
  state.fails = (state.fails ?? 0) + 1;
  if (state.fails >= 2) {
    state.fails = 0;
    replies.push({
      content: "I may not have understood that. Would you like a member of our team to help you?",
      options: [BTN.human, BTN.call, BTN.all],
    });
  } else {
    replies.push({ content: "Sorry, I didn't quite get that. You can pick one of these or ask about a solution, price, demo or event:", options: menuOptions(k) });
  }
  return notUnderstood();
}
