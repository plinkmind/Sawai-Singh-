// PlinkMind built-in sales bot — no paid AI, no API key.
// Pure logic: takes the visitor's message + current state + knowledge, returns replies and lead updates.
// index.ts does all the database work.

// deno-lint-ignore-file no-explicit-any

export type Reply = { content: string; options?: string[] };

export type BotState = {
  step?: "menu" | "ask_name" | "ask_contact" | "ask_org" | "ask_time" | "ask_need";
  handoff_at?: string; // when the chat was handed to the team (the bot comes back if nobody answers)
  replaces?: string;   // a booked call this booking moves to a new time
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
  booked?: { id: string; label: string } | null; // this visitor's next booked or requested call
};

export type TurnResult = {
  replies: Reply[];
  state: BotState;
  leadPatch: Record<string, unknown>; // fields to save on the lead (empty = nothing to save)
  handoff: boolean; // true = hand the chat to a human
  unknown?: boolean; // the bot didn't understand (index.ts may ask the AI model instead)
  booking?: { iso: string | null; label: string; kind: "demo" | "callback"; replaces?: string }; // a call to save + alert the team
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
  move: "🔁 Choose another time",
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
    const replaces = state.replaces;
    const urgent = k.settings?.contact_phone ? ` For anything urgent, call us at ${k.settings.contact_phone}.` : "";
    const onPhone = leadNow.phone ? ` on ${leadNow.phone}` : "";
    patch.stage = kind === "demo" ? "demo_booked" : "qualified";
    patch.notes_append = `${kind === "demo" ? "Demo call" : "Call"} ${slot ? "booked" : "requested"}: ${label}${slot ? " (India time)" : ""}`;
    booking = { iso: slot?.iso ?? null, label, kind, ...(replaces ? { replaces } : {}) };
    Object.assign(state, { step: "menu", goal: undefined, slots: undefined, replaces: undefined });
    replies.push({
      content: slot
        ? `${replaces ? "Moved" : "Booked"} ✅ ${label} (India time). We'll call you${onPhone}.${urgent}`
        : `Thanks! ✅ We've noted "${label}". Our team will confirm the exact time with you${onPhone}.${urgent}`,
    });
    // keep the conversation going: one question that makes the call useful
    if (!String(leadNow.requirement ?? "").trim()) {
      state.step = "ask_need";
      replies.push({ content: "To make the call useful, what would you like to discuss? A line about your requirement helps us prepare (e.g. how many sites or users, location, timeline).", options: [BTN.skip] });
    } else {
      replies.push({ content: "Is there anything you'd like to know before the call?", options: [BTN.all] });
    }
    return done();
  }

  if (state.step === "ask_need") {
    state.step = "menu";
    if (sameButton(raw, BTN.skip) || has(t, WORDS.skip)) {
      replies.push({ content: "No problem. We'll talk soon! Anything else I can help with?", options: [BTN.all] });
      return done();
    }
    // a question instead of an answer → answer it (and keep what they wrote)
    if (raw.includes("?")) {
      const next = botTurn(text, { ...state, step: "menu" }, lead, k);
      next.leadPatch.requirement_append = next.leadPatch.requirement_append ?? raw.slice(0, 500);
      return next;
    }
    patch.requirement_append = raw.slice(0, 500);
    replies.push({ content: "Thanks, noted ✅ Our team will come prepared. Anything else I can help with?", options: [BTN.all] });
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

  if (k.booked && (sameButton(raw, BTN.move) || sameButton(raw, BTN.call) || sameButton(raw, BTN.demo) || has(t, WORDS.call) || has(t, ["reschedule", "change time", "another time", "different time"]))) {
    if (!sameButton(raw, BTN.move) && !has(t, ["reschedule", "change", "another", "different", "move"])) {
      replies.push({ content: `You already have a call with us: ${k.booked.label} ✅\n\nWould you like to move it to another time?`, options: [BTN.move, BTN.all] });
      return done();
    }
    state.goal = state.goal ?? "callback";
    state.replaces = k.booked.id;
    const slots = (k.slots ?? []).slice(0, 3);
    Object.assign(state, { step: "ask_time", slots });
    replies.push({ content: "Sure. Pick a new time (India time) or type one:", options: [...slots.map((x) => x.label), BTN.other] });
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

// ───────────── AI-led conversation (when an AI model is connected) ─────────────
// The model talks, understands and qualifies; the booking itself (name, phone, time) stays
// with the rules above, which never get a phone number or a time wrong.
export type AiTurn = {
  reply: string;
  action: "none" | "book_call" | "book_demo" | "human";
  offering: number | null;          // 1-based, in the order given to the model
  lead: { name?: string; organization?: string; city?: string; requirement?: string; budget?: string; timeline?: string };
};

/** Is this a message the AI should handle (free text, not a button, not an answer to a form question)? */
export function aiShouldHandle(raw: string, state: BotState, k: Knowledge): boolean {
  if (state.step && state.step !== "menu") return false;
  const r = raw.trim();
  if (!r || r.length > 1500) return false;
  if (Object.values(BTN).some((b) => sameButton(r, b))) return false;
  if (k.offerings.some((o) => sameButton(r, o.name)) || r.startsWith(JOIN)) return false;
  return true;
}

/** Reads the model's JSON answer; null when it isn't usable (the rules answer instead). */
export function parseAiTurn(raw: string): AiTurn | null {
  const m = String(raw ?? "").match(/\{[\s\S]*\}/);
  if (!m) return null;
  let j: any;
  try { j = JSON.parse(m[0]); } catch { return null; }
  const reply = typeof j?.reply === "string" ? j.reply.trim() : "";
  if (reply.length < 2 || reply.length > 1200 || /https?:\/\//i.test(reply)) return null;
  const action = ["none", "book_call", "book_demo", "human"].includes(j.action) ? j.action : "none";
  const n = Number(j.offering);
  const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() && !/^(null|none|unknown|n\/a)$/i.test(v.trim()) ? v.trim().slice(0, max) : undefined);
  const l = j.lead ?? {};
  return {
    reply, action, offering: Number.isInteger(n) && n >= 1 ? n : null,
    lead: { name: str(l.name, 60), organization: str(l.organization, 200), city: str(l.city, 80), requirement: str(l.requirement, 500), budget: str(l.budget, 80), timeline: str(l.timeline, 80) },
  };
}

/** Turns the model's answer into the same result the rules produce. */
export function applyAiTurn(ai: AiTurn, text: string, stateIn: BotState, lead: any, k: Knowledge): TurnResult {
  const state: BotState = { step: "menu", fails: 0, ...stateIn };
  const replies: Reply[] = [];
  const patch: Record<string, unknown> = {};
  const contact = extractContact(text);
  if (contact.phone && !lead?.phone) patch.phone = contact.phone;
  if (contact.email && !lead?.email) patch.email = contact.email;
  // only what the visitor said about themselves; never overwrite what we already know
  if (ai.lead.name && !lead?.name && cleanName(ai.lead.name).length >= 2) patch.name = cleanName(ai.lead.name);
  if (ai.lead.organization && !lead?.organization) patch.organization = ai.lead.organization;
  if (ai.lead.city && !lead?.city) patch.city = ai.lead.city;
  if (ai.lead.requirement) patch.requirement_append = ai.lead.requirement;
  const extra = [ai.lead.budget && `Budget: ${ai.lead.budget}`, ai.lead.timeline && `Timeline: ${ai.lead.timeline}`].filter(Boolean).join(" · ");
  if (extra && !String(lead?.notes ?? "").includes(extra)) patch.notes_append = extra;
  const o = ai.offering ? k.offerings[ai.offering - 1] : null;
  if (o && !lead?.offering_id) { patch.offering_id = o.id; patch.interest = o.name; state.offering_id = o.id; }
  const leadNow = { ...(lead ?? {}), ...patch };

  if (ai.action === "human") {
    replies.push({ content: ai.reply });
    replies.push({
      content: (k.settings?.handoff_message || "I've asked a member of our team to join this chat. They will reply here shortly.") +
        (leadNow.phone || leadNow.email ? "" : "\n\nMeanwhile, please share your phone number in case we miss you here."),
    });
    return { replies, state: { ...state, step: "menu", goal: undefined }, leadPatch: patch, handoff: true };
  }
  if (ai.action === "book_call" || ai.action === "book_demo") {
    // an existing call: the rules offer to move it
    if (k.booked) return botTurn(BTN.call, state, lead, k);
    replies.push({ content: ai.reply });
    state.goal = ai.action === "book_demo" ? "demo" : "callback";
    const next = nextCollect(state, leadNow, k);
    replies.push(next.reply);
    Object.assign(state, next.state);
    Object.assign(patch, next.patch);
    return { replies, state, leadPatch: patch, handoff: false };
  }
  replies.push({ content: ai.reply, options: o ? [BTN.demo, BTN.call, BTN.all] : [BTN.call, BTN.all] });
  return { replies, state, leadPatch: patch, handoff: false };
}

/** What the model is told: the facts it may use, what is known about the visitor, and how to answer. */
export function aiSystemPrompt(k: Knowledge, lead: any): string {
  const s = k.settings ?? {};
  const offerings = k.offerings.slice(0, 15).map((o, i) =>
    `${i + 1}. ${o.name}: ${String(o.description ?? "").slice(0, 280)}${o.target_customers ? ` For: ${String(o.target_customers).slice(0, 120)}.` : ""}${o.use_cases ? ` Uses: ${String(o.use_cases).slice(0, 160)}.` : ""}${o.price_range ? ` Price: ${o.price_range}.` : ""}`).join("\n");
  const faqs = k.faqs.slice(0, 25).map((f) => `Q: ${f.question} A: ${String(f.answer ?? "").slice(0, 240)}`).join("\n");
  const events = k.events.slice(0, 5).map((e) => `- ${e.title} on ${new Date(e.start_at).toDateString()}${e.city ? ` in ${e.city}` : ""}`).join("\n");
  const known = lead
    ? ["name", "organization", "city", "phone", "email", "interest", "requirement"].filter((f) => lead[f]).map((f) => `${f}: ${String(lead[f]).slice(0, 200)}`).join("; ")
    : "";
  return `You are the sales assistant on the website of ${s.company_name || "our company"}. ${String(s.about ?? "").slice(0, 600)}
Tone: ${s.tone || "friendly, helpful and concise"}.

WHAT WE SELL (numbered):
${offerings || "(not set up yet)"}
${faqs ? `\nFAQ:\n${faqs}` : ""}${events ? `\nEVENTS:\n${events}` : ""}
${known ? `\nALREADY KNOWN ABOUT THIS VISITOR: ${known}` : ""}${k.booked ? `\nThis visitor already has a call booked: ${k.booked.label}.` : ""}

HOW TO TALK:
- Help the visitor like a good salesperson: answer their question from the facts above, then ask ONE short question that moves things forward (what they need, for whom, where, how many, by when).
- When they show interest, or ask to talk, call, meet, get a quote or see a demo: set action "book_call" (or "book_demo" for a demo) and reply with ONE short sentence, no question. The booking form then asks for their name, phone and time; never ask for those yourself.
- Set action "human" only if they clearly ask for a person, or are upset.
- Never invent prices, dates, features, discounts or promises. If the facts don't cover it, say the team will confirm on a call and set action "book_call".
- Reply in the visitor's language (English, Hindi or Hinglish), under 70 words, plain text, no links.

Answer ONLY with JSON:
{"reply": "...", "action": "none|book_call|book_demo|human", "offering": number of the offering they mean or null,
 "lead": {"name": only if they told you, "organization": ..., "city": ..., "requirement": what they need in their words, "budget": ..., "timeline": ...}}
Use null for anything not said.`;
}
