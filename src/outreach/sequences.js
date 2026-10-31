// ─────────────────────────────────────────────────────────────
// Phase 3 outreach: sequences, message templates and library.
// Edit the wording here; the Outreach page updates automatically.
//
// Placeholders filled from each prospect:
//   {first_name} {school} {hook} {chapter} {toolkit_link} {demo_link} {your_name}
// A message with an empty placeholder can't be marked as sent.
// ─────────────────────────────────────────────────────────────

// Your public site address, if different from where this app runs
// (e.g. 'https://schools.plinkmind.world'). Leave empty to use this app's address.
export const SITE_URL = '';
export const siteUrl = () => (SITE_URL || window.location.origin).replace(/\/$/, '');

// What the chatbot receives when someone opens a demo link (starts the demo booking flow)
const DEMO_START = 'Book a demo';

// Email limit per day before the page warns you (sending personally keeps you out of spam)
export const DAILY_EMAIL_LIMIT = 30;

export const LABELS = {
  first_name: 'First name',
  school: 'School / group',
  hook: 'Personal hook',
  chapter: 'Chapter',
  toolkit_link: 'Toolkit link',
  demo_link: 'Demo link',
  your_name: 'Your name',
};

export const CHANNEL_LABEL = {
  email: 'Email',
  linkedin_connect: 'LinkedIn connect note',
  linkedin_dm: 'LinkedIn message',
};

const SIGN = '\n\n{your_name}\nPlinkMind';
const OPT_OUT = "\n\nIf this isn't relevant, just reply \"no\" and I won't email again.";

export const SEQUENCES = {
  A: {
    name: 'A · Principal / Director',
    short: 'Seq A',
    ref: 'seq-a',
    who: 'Principals and directors',
    steps: [
      {
        day: 0,
        channel: 'email',
        subject: 'A Class 8 science idea for {school}',
        body:
          'Hi {first_name},\n\n{hook} We put together 12 VR lesson ideas mapped to Classes 6–10 for school leaders working on NEP\'s experiential learning goals. Free, no sign-up pitch: {toolkit_link}\n\nIdea 01 (inside the animal cell) is the one students talk about most.' +
          SIGN + OPT_OUT,
      },
      {
        day: 3,
        channel: 'linkedin_connect',
        body: 'Hi {first_name}, I work with schools on experiential learning through VR. {hook} Would be glad to connect.',
      },
      {
        day: 7,
        channel: 'email',
        subject: 'The most expensive VR lab',
        body:
          "{first_name}, one common problem: schools buy headsets, then nobody uses them. Three rules prevent it — content before hardware, one weekly timetable slot, one teacher champion.\n\nIs experiential learning on {school}'s plan for this session?" +
          SIGN + OPT_OUT,
      },
      {
        day: 14,
        channel: 'email',
        subject: 'One class, one lesson',
        body:
          "{first_name}, if it would help to see it rather than read about it, we can run a free 15-minute VR lesson with one of your classes, on campus or online. Happy to fit your timetable: {demo_link}\n\nAnd if the timing isn't right, no follow-ups from me." +
          SIGN,
      },
    ],
  },

  B: {
    name: 'B · Coordinator / Science HOD',
    short: 'Seq B',
    ref: 'seq-b',
    who: 'Academic coordinators, science heads, teachers',
    steps: [
      {
        day: 0,
        channel: 'linkedin_connect',
        body: 'Hi {first_name}, I design VR science lessons for Classes 6–10. Would love to connect with coordinators working on experiential learning.',
      },
      {
        day: 2,
        channel: 'linkedin_dm',
        note: 'Send only after they accept your connection request.',
        body:
          'Thanks for connecting! Two lesson ideas you can use even without VR:\n1. Inside the cell — ask "which part would you protect first, and why?"\n2. The heart\'s four chambers — "why not just one?"\n\nWhich chapter do your students find hardest?',
      },
      {
        day: 6,
        channel: 'linkedin_dm',
        note: 'Put the chapter they named in the prospect\'s Chapter field. No reply? Use a chapter for their class, e.g. "cell structure".',
        body: "Following on from {chapter}: here's our free toolkit with 12 ideas and a one-page readiness checklist your team can use: {toolkit_link}",
      },
      {
        day: 12,
        channel: 'linkedin_dm',
        body:
          'Would you like to see {chapter} taught in VR with your own students? We run free demo lessons for one class — your coordinators can judge it before anyone decides anything: {demo_link}',
      },
    ],
  },

  C: {
    name: 'C · School group / Trustee',
    short: 'Seq C',
    ref: 'seq-c',
    who: 'School group owners and trustees',
    steps: [
      {
        day: 0,
        channel: 'email',
        subject: "An open-day idea for {school}'s admissions season",
        body:
          "Hi {first_name},\n\n{hook} A VR station at open day gives parents something to remember your schools by — they put on a headset and see what their child will learn. Here's a short checklist to set one up: {toolkit_link}" +
          SIGN + OPT_OUT,
      },
      {
        day: 4,
        channel: 'linkedin_connect',
        body: "Hi {first_name}, I work with school groups on immersive learning. Following {school}'s growth with interest — would be glad to connect.",
      },
      {
        day: 9,
        channel: 'email',
        subject: '3 questions to ask any VR vendor',
        body:
          "{first_name}, whoever you work with:\n1. What's the total cost per student per year?\n2. Which chapters is the content mapped to?\n3. How do you make sure teachers use it weekly?\n\nThese separate real programmes from expensive gadgets." +
          SIGN + OPT_OUT,
      },
      {
        day: 16,
        channel: 'email',
        subject: 'A pilot at one campus?',
        body:
          "{first_name}, if you'd like to test this before any decision, we can run free demo lessons at one {school} campus and share what students and teachers said. Would one campus be worth trying? {demo_link}" +
          SIGN,
      },
    ],
  },
};

export const ROLES = [
  'Principal / Director',
  'Academic coordinator',
  'Science HOD / Teacher',
  'School group owner',
  'Trustee / Management',
  'Other',
];

export function defaultSequenceFor(role) {
  if (role === 'Academic coordinator' || role === 'Science HOD / Teacher') return 'B';
  if (role === 'School group owner' || role === 'Trustee / Management') return 'C';
  return 'A';
}

// ───────────── helpers ─────────────
export const ymd = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const addDaysYmd = (s, n) => {
  const d = new Date(`${s}T00:00:00`);
  d.setDate(d.getDate() + n);
  return ymd(d);
};

const TITLES = /^(mr|mrs|ms|miss|dr|prof|shri|smt|sri|sir|madam)\.?$/i;
export function firstName(name) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  const real = parts.filter((p) => !TITLES.test(p));
  if (!real.length) return '';
  // "Mrs. Anjali Mehta" → "Anjali"; a title with only a surname ("Dr. Rao") keeps the title
  return parts.length > 1 && TITLES.test(parts[0]) && real.length === 1 ? `${parts[0]} ${real[0]}` : real[0];
}

export const trackingLinks = (sequenceKey) => {
  const ref = SEQUENCES[sequenceKey]?.ref ?? 'outreach';
  return {
    toolkit_link: `${siteUrl()}/schools?ref=${ref}#toolkit`,
    demo_link: `${siteUrl()}/chat?page=${ref}&start=${encodeURIComponent(DEMO_START)}`,
  };
};

export function buildMessage(p, step, yourName) {
  const hook = (p.hook ?? '').trim();
  const vars = {
    first_name: firstName(p.name),
    school: (p.organization ?? '').trim(),
    hook: hook && !/[.!?]$/.test(hook) ? `${hook}.` : hook,
    chapter: (p.chapter ?? '').trim(),
    your_name: (yourName ?? '').trim(),
    ...trackingLinks(p.sequence),
  };
  const missing = new Set();
  const fill = (t) =>
    t
      ? t.replace(/\{(\w+)\}/g, (_, k) => {
          if (vars[k]) return vars[k];
          missing.add(k);
          return `[${LABELS[k] ?? k}]`;
        })
      : '';
  return { subject: fill(step.subject), body: fill(step.body), missing: [...missing] };
}

// ───────────── Copy-ready library: community posts and DM scripts ─────────────
export const LIBRARY = [
  {
    group: 'Community',
    title: 'Quora answer: experiential learning under NEP 2020',
    where: 'Quora',
    text:
      "The policy's shift is from memorising to understanding by doing. Three things that work in practice: (1) start with the 2–3 chapters students find hardest, not the whole syllabus; (2) give each class one fixed weekly slot for an experience-led lesson — a lab, a field visit, a model, a VR session — followed by discussion; (3) appoint one teacher champion who tries it first and helps colleagues. Measure with a simple before/after quiz.\n\nDisclosure: I work at PlinkMind, where we build VR lessons for schools; we published a free toolkit with 12 lesson ideas if useful: {toolkit_link}",
  },
  {
    group: 'Community',
    title: 'Reddit discussion prompt',
    where: 'r/Teachers and Indian teaching communities',
    text:
      'Title: Which science topic do your students struggle to picture, no matter how you explain it?\n\nFor me it\'s the inside of a cell — the textbook diagram flattens everything. What\'s yours, and what\'s the best trick you\'ve found for it? (Models, analogies, videos, role-play — all welcome.)',
  },
  {
    group: 'Community',
    title: 'LinkedIn group post for school leaders',
    where: 'LinkedIn groups',
    text:
      'Open question for school leaders: when a new teaching tool fails, is it usually the tool, the timetable, or the training? VR labs often sit unused not because the content is weak but because no one schedules them. Curious how others make new initiatives stick past the first month.',
  },
  {
    group: 'Community',
    title: 'Facebook teacher group value drop',
    where: 'CBSE / state-board teacher groups',
    text:
      "Free resource for science and geography teachers (Classes 6–10): 12 lesson ideas with a discussion question for each — inside the cell, the heart's four chambers, the solar system to scale, inside the Earth and more. They work with VR, but the discussion questions work in any classroom.\n\nDisclosure: made by our team at PlinkMind. Comment and I'll share the link.",
  },
  {
    group: 'Community',
    title: 'Reply: "Is VR in schools just a gimmick?"',
    where: 'Any discussion',
    text:
      "Fair question. It's a gimmick when schools buy headsets without lessons mapped to their syllabus, or when it isn't on the timetable. It's worth it for topics students can't see — cells, atoms, the Earth's layers — used for 10–15 minutes and followed by discussion. Before buying anything, ask any vendor for the total cost per student per year and which chapters the content covers. (I work at PlinkMind, so I'm biased — happy to share what we've seen work.)",
  },
  {
    group: 'DM flow',
    title: 'DM 1 — they commented a keyword',
    where: 'LinkedIn, within 24 hours',
    text: 'Hi {first_name}, thanks for commenting! Here are the 12 VR lesson ideas I mentioned: {toolkit_link}\n\nWhich class or chapter would you try first?',
  },
  {
    group: 'DM flow',
    title: 'Connect note — they liked or reposted',
    where: 'LinkedIn',
    text: 'Hi {first_name}, saw you liked my post on {topic}. I work on experiential learning for schools — would be glad to connect.',
  },
  {
    group: 'DM flow',
    title: 'DM 1 after they accept',
    where: 'LinkedIn',
    text: 'Thanks for connecting! One idea you can use this week: {lesson idea + discussion question}. What do your students find hardest to picture?',
  },
  {
    group: 'DM flow',
    title: 'DM 2 — after they reply',
    where: 'LinkedIn',
    text: "That's a great one. For {their chapter}, students could {matching idea}. Happy to share more — what class is it for?",
  },
  {
    group: 'DM flow',
    title: 'Demo invite',
    where: 'LinkedIn, only after a reply',
    text: 'Would you like to see {chapter} in VR with your own students? We run a free 15-minute demo lesson for one class: {demo_link}',
  },
  {
    group: 'DM flow',
    title: 'Day-5 follow-up — no reply',
    where: 'LinkedIn, once only',
    text: 'Thought this might help: a one-page checklist schools use before starting VR lessons — {toolkit_link}. No need to reply.',
  },
];

// Fill only the link placeholders in library text (the rest you personalise by hand)
export function fillLinks(text, ref = 'dm') {
  return text
    .replace(/\{toolkit_link\}/g, `${siteUrl()}/schools?ref=${ref}#toolkit`)
    .replace(/\{demo_link\}/g, `${siteUrl()}/chat?page=${ref}&start=${encodeURIComponent(DEMO_START)}`);
}
