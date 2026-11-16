# PlinkMind Sales

> **Latest update:** see [UPDATE-BATCH6.md](UPDATE-BATCH6.md) — buyer-intent discovery (no city needed, matches saved before a contact is known), the six-item menu with everything else under Settings, and the schedule-secret fix. Page names below from before this update map to their new places in that file.


**PlinkMind's sales & marketing app.** It finds people who need what PlinkMind sells, contacts them, talks with them through a chatbot, books calls and tracks every deal until it's won.

**Latest update:** [`UPDATE-BATCH5.md`](UPDATE-BATCH5.md) — many customers in one app (organisations), the six AI agents with a real task queue, and website intelligence.

**New here?** After installing (section 2), open **Get started** in the app: add your website, what you sell and your cities, and it starts finding real organisations with an email or phone number by itself. What changed in the latest update: [`UPDATE-BATCH4.md`](UPDATE-BATCH4.md) (team roles, lead sharing, bulk actions, email performance).

Runs on **free plans** (Supabase + Vercel or Netlify). AI is optional: everything works without it.

---

## Contents

1. [What the app does](#1-what-the-app-does)
2. [Start here: setup checklist](#2-start-here-setup-checklist)
3. [Database steps, in order](#3-database-steps-in-order)
4. [Backend functions](#4-backend-functions)
5. [Run locally & deploy](#5-run-locally--deploy)
6. [Downloading data (CSV)](#6-downloading-data-csv)
7. [Project structure](#7-project-structure)
8. [Detailed guides](#8-detailed-guides)
9. [Before going live](#9-before-going-live)

---

## 1. What the app does

The sidebar is grouped the way a sale moves: **find → talk → close**, plus the setup pages that feed the bot.

| Section | Page | What it's for |
|---|---|---|
| **Overview** | **Get started** | 5 steps that set everything to work, plus a live check that every automatic part is running |
| | **Dashboard** | Chats, leads, demos, revenue won, open pipeline, hot leads at a glance |
| | **AI Agents** | The six agents: real status, what they found, Start / Pause / Stop, activity log; connect your website |
| | **Insights** | Funnel, where leads come from, A/B test winner, why deals were won or lost, weekly review |
| | **Email performance** | Sent → opened → replied → call booked, by step, offering and kind of contact; best subject lines; advice |
| **Prospecting** | **Opportunities** | Tenders and public posts that match your offerings, found every 3 hours and scored by match %. Email them, open the email in Gmail, or **download them as CSV** with email, phone and a Gmail link per contact |
| | **Find clients** | Search "CBSE schools in Jaipur": real organisations from **OpenStreetMap (free, no key)**, Google Maps / Serper or Apollo, with checked official emails and phones |
| | **Sources** | Everything the finder reads: automatic news and tender searches, ready-made platforms, your own sources, each with its status |
| | **Outreach** | Ready-made message sequences for principals, coordinators and school groups, with a daily to-do |
| **Sell** | **Inbox** | Every chat and email conversation, live. **Take over** from the bot any time |
| | **Calls** | Calls booked by the chatbot or Autopilot, with video links and reminders |
| | **Leads pipeline** | New → Qualified → Demo booked → Proposal → Won / Lost. Drag and drop, hot/warm/cold, assign to team members, bulk actions, proposals as PDF, CSV export |
| **Setup** | **Team** | Invite people, Admin / Rep roles, turn access off, share new leads automatically |
| | **Offerings** | What you sell. The bot explains these and the finder searches for them |
| | **Events** | Expos, demos and webinars the bot invites people to |
| | **Bot knowledge** | Tabs: Company · Chatbot (greeting, FAQs) · Email & calls · Autopilot · Channels (Messenger / Instagram / WhatsApp) |
| | **Website widget** | One line of code that puts the chatbot on plinkmind.world |

**Roles:** *Admins* see everything. *Reps* see Overview, Prospecting and Sell, but not the Setup pages or Sources, and can't delete leads. Everyone who had a login before Batch 4 is an Admin.

**Public pages (no login):** `/chat` (the chatbot), `/schools` (landing page), `/vr-lab-for-schools` (article).

### How the pieces work together

```
 Get started (website + offerings + cities)
        │ creates the searches
        ▼
 Every 3 hours:  Sources (news, tenders, platforms)  ─┐
                 one Find clients search (OpenStreetMap…) ─┤  only results WITH an email or phone are kept
                                                           ▼
                                                    Opportunities ──► Autopilot emails the ones with an email
                                                           │                   │
                                                           ▼                   ▼
                                               Download CSV / Gmail    Replies → bot books a call
                                               (call the phone-only ones)      │
 Website chatbot  ─────────────────────────────────────────────────────► Leads pipeline ──► Won
```

**The contact rule:** with *Only keep results with a contact* on (the default), nothing is saved unless it has an email or a phone number. Switch it in **Get started → step 3** or **Bot knowledge → Company**.

**What "automatic" can and can't reach:** public news, tender portals, RSS feeds, APIs you have keys for, OpenStreetMap, and organisations' own websites are read automatically. LinkedIn, Facebook and Instagram don't allow automatic reading, so for those use the **Save to PlinkMind** button while you browse, or import a Sales Navigator CSV on Find clients.

---

## 2. Start here: setup checklist

About an hour in total. Each step links to the detail below.

- [ ] **Supabase project**: create a free project at [supabase.com](https://supabase.com)
- [ ] **Database**: run the SQL files in order ([section 3](#3-database-steps-in-order))
- [ ] **Logins**: Supabase → Authentication → turn **off** "Allow new users to sign up", add yourself under **Users → Add user**, set **URL Configuration → Site URL** to your app address, then invite everyone else from the app's **Team** page
- [ ] **Backend functions**: deploy `chat`, `finder`, `notify`, `autopilot`, `orchestrator` with **Verify JWT off** ([section 4](#4-backend-functions))
- [ ] **App**: add your Supabase URL and key to `.env`, run it, and deploy it ([section 5](#5-run-locally--deploy))
- [ ] **Content**: fill in Offerings, Bot knowledge and Events ([section 9](#9-before-going-live))
- [ ] **Website**: paste the widget script on plinkmind.world (**Website widget** page)
- [ ] **Get started**: open it in the app and do the 5 steps — this is what starts the automatic client finding

---

## 3. Database steps, in order

Supabase → **SQL Editor** → paste each file → **Run**. Always in this order. Files 022 and later are safe to run again.

| # | File | Adds |
|---|---|---|
| 1 | `001_init.sql` | Core tables, security, starter offerings |
| 2 | `002_builtin_bot.sql` | Chatbot memory, buttons, starter FAQs |
| 3 | `003_outreach.sql` | Outreach prospects and message log |
| 4 | `004_insights.sql` | Page views, weekly reviews, Insights report |
| 5 | `005_finder_calls.sql` | Opportunities, sources, calls, alerts, email log |
| 6 | `006_schedule.sql` ⚙️ | Runs the finder every 3 h and call reminders |
| 7 | `007_auto_sources.sql` | Finder builds its own searches from Offerings |
| 8 | `008_connectors.sql` | Platform connectors (iDEX, tender portals), auto-leads |
| 9 | `009_api_sources.sql` | API sources + server-only API key storage |
| 10 | `010_autopilot.sql` | AI sales bot: email conversations, Waste, AI settings |
| 11 | `011_autopilot_schedule.sql` ⚙️ | Runs the Autopilot every 15 min |
| 12 | `012_delete_opportunities.sql` | Bulk delete on Opportunities |
| 13 | `013_advanced.sql` | AI fit check, deadlines, hot/warm/cold, next steps, tracking |
| 14 | `014_advanced_schedule.sql` ⚙️ | Daily to-do email + Monday report |
| 15 | `015_channels.sql` | Messenger, Instagram, WhatsApp, Google Calendar |
| 16 | `016_client_finder.sql` | Find clients: verified organisations |
| 17 | `017_more_sources.sql` | Serper Maps, Apollo decision makers, CSV import |
| 18 | `018_contact_rule_setup.sql` | Contact rule, free OpenStreetMap searches, Get started page |
| 19 | `019_rate_limits.sql` | Per-IP limits on the public chatbot (stops spam leads) |
| 20 | `020_team_roles.sql` | Admin / Rep roles, Team page, automatic lead sharing |
| 21 | `021_email_performance.sql` | Email step tracking and the Email performance report |
| 22 | `022_organizations.sql` | Organisations: every row belongs to one; existing data becomes the first organisation |
| 23 | `023_agents.sql` | The six agents, their task queue, website / business profile / ideal customer tables |
| 24 | `024_orchestrator_schedule.sql` ⚙️ | Runs the orchestrator every 2 minutes (replaces the 006 and 011 schedules) |

After 022–023, run `supabase/checks/verify_batch5.sql`: every row should say `ok = true`. Once 022 has run, files 001–021 refuse to run again (on purpose).

⚙️ **Schedule files:** run these *after* deploying the functions. First replace `YOUR-PROJECT-REF` (from your Supabase URL) and `YOUR-CRON-SECRET` (the same random text you save as the `CRON_SECRET` function secret) inside the file.

---

## 4. Backend functions

All four live in `supabase/functions/` and must have **Verify JWT turned off** (website visitors and the scheduler aren't logged in; each function checks its own access).

| Function | Files | Job |
|---|---|---|
| `chat` | `index.ts`, `bot.ts`, `ai.ts`, `extras.ts`, `channels.ts`, `security.ts` | Website chatbot, Messenger / Instagram / WhatsApp, call booking |
| `finder` | `index.ts`, `feeds.ts`, `match.ts`, `auto.ts`, `web.ts`, `api.ts`, `smart.ts`, `ai.ts`, `prospects.ts`, `security.ts` | Finds and scores opportunities and organisations (OpenStreetMap, Google Maps, Serper, Apollo), keeps only ones with a contact |
| `notify` | `index.ts`, `security.ts` | Emails through Brevo, call reminders, daily and weekly reports |
| `autopilot` | `index.ts`, `brain.ts`, `ai.ts`, `extras.ts`, `security.ts` | AI sales bot: emails, reads replies, books calls, sorts leads and Waste |
| `orchestrator` | `index.ts`, `website.ts`, `ai.ts`, `security.ts`, `tenant.ts`, `tasks.ts` | Plans and hands out agent tasks per organisation, retries and recovers them; reads the customer's website |

Since Batch 5 every function also needs `tenant.ts`, and `finder`, `notify`, `autopilot` need `tasks.ts` (see `UPDATE-BATCH5.md`).

**With the Supabase CLI (fastest):**
```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase functions deploy chat --no-verify-jwt
supabase functions deploy finder --no-verify-jwt
supabase functions deploy notify --no-verify-jwt
supabase functions deploy autopilot --no-verify-jwt
```

**In the browser:** Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor** → use the exact name above, add every file listed with the same name and contents, **Deploy**, then **Settings → Verify JWT: off**.

Secrets each function needs (Brevo key, `CRON_SECRET`, optional AI and Google keys) are listed in the guides in [section 8](#8-detailed-guides).

**Optional secret `ALLOWED_ORIGINS`** (all four functions): your app's address(es), comma-separated, e.g. `https://sales.plinkmind.world,http://localhost:5173`. Browsers on any other site then can't call the functions. Leave it unset to allow every site (the old behaviour).

**Shared files:** `ai.ts`, `extras.ts` and `security.ts` are written once in `supabase/functions/_shared/` and copied into each function by `npm run sync:shared`. Edit the `_shared` file, run the command, then deploy. Each copy starts with a "GENERATED … do not edit" line.

---

## 5. Run locally & deploy

**Run on your computer:**
```bash
cp .env.example .env      # paste your Supabase URL and anon key
npm install
npm run dev
```
Open http://localhost:5173 and sign in. The chatbot is at http://localhost:5173/chat.

**Check before you push** (needs Node 22.18 or newer):
```bash
npm test          # the contact, email, CSV, chatbot and security rules
npm run check     # tests + shared files in sync + production build
```
GitHub runs `npm run check` on every push (`.github/workflows/check.yml`); a red ✗ means don't deploy that commit.

**Deploy to Vercel (free):** push to GitHub → Vercel **Add New → Project** → import it → add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under **Environment Variables** → Deploy. `vercel.json` handles page routing.

**Or Netlify (free):** **Add new site → Import from Git** (settings come from `netlify.toml`) → add the same two variables → Deploy.

**Install as an app:** in Chrome open the deployed site → menu → **Install app** (phone: **Add to Home screen**).

---

## 6. Downloading data (CSV)

### Opportunities → Download CSV

Top right of **Opportunities**, or in the bar that appears when you tick cards. Choose:

- **Selected opportunities**: only the cards you ticked
- **This tab**: the current tab with your offering and match % filters (every row, not just the first 200 on screen)
- **All opportunities**: every tab (deleted ones left out)

Tick **Only with contact details** to get a clean call / email list.

| Column | Contains |
|---|---|
| Organisation, Contact name, Contact role | Who to talk to |
| Email, Gmail address?, Email check | The address, whether it's a Gmail account, and whether it was verified |
| Phone | Phone number as published |
| **Open in Gmail** | A link that opens Gmail with the email **already written** for that opportunity. Nothing is sent until you press Send |
| Opportunity, Type, Offering, Match %, AI check, Status | What it is and how good a fit |
| Budget, Deadline, Source, Link, Found on, Emailed on | Details and where it came from |
| Matched words, Summary | Why it matched |

Each card in **New** also has an **Open in Gmail** button, and the **Write email** window has one too, if you'd rather send from your own Gmail than through Brevo.

### Leads pipeline → Export CSV

All leads matching your current search / filter: contact details, stage, deal value, score, temperature, next step, notes.

Both files open correctly in Excel, Google Sheets and Numbers (UTF-8, so ₹ and Hindi text show properly).

---

## 7. Project structure

```
plinkmind-sales/
├── README.md                  ← you are here
├── SETUP-*.md, CLIENT-SOURCES.md, UPDATE-BATCH1.md   ← detailed guides
├── .env.example               ← copy to .env
├── public/
│   ├── widget.js              ← the chatbot script for plinkmind.world
│   └── sw.js, manifest        ← "install as an app"
├── src/
│   ├── App.jsx                ← all pages and their addresses
│   ├── index.css              ← all app styles
│   ├── lib/
│   │   ├── supabase.js        ← database connection, pipeline stages, date/₹ formatting
│   │   ├── csv.js             ← every "Download CSV" button uses this
│   │   ├── gmail.js           ← "Open in Gmail" links
│   │   ├── chatApi.js         ← talks to the chat function
│   │   ├── team.jsx           ← who is signed in, Admin / Rep, AdminOnly
│   │   ├── leadFilters.js     ← Leads filters (owner, search…)
│   │   └── emailStats.js      ← Email performance numbers and advice
│   ├── components/            ← sidebar layout, modal, alerts, settings panels, CSV dialog
│   ├── pages/                 ← one file per sidebar page
│   ├── finder/
│   │   ├── setupPlan.js       ← Get started: offerings + cities → client searches
│   │   ├── opportunityData.js ← Opportunities tabs, statuses, CSV columns
│   │   ├── drafts.js          ← wording of the email for each opportunity
│   │   └── platforms.js       ← ready-made sources (tender portals, APIs)
│   ├── outreach/sequences.js  ← wording of the outreach messages
│   └── marketing/             ← public /schools and /vr-lab-for-schools pages
└── supabase/
    ├── migrations/            ← database steps 001–021 (section 3)
    ├── checks/                ← read-only queries to confirm a migration worked
    └── functions/             ← chat, finder, notify, autopilot (section 4); _shared/ = files copied into each

tests/                         ← npm test (Node's built-in runner, no extra packages)
scripts/sync-shared.mjs        ← npm run sync:shared
```

**Where to change things:**

| To change… | Edit |
|---|---|
| What the chatbot says | **Offerings** and **Bot knowledge** in the app (no code) |
| Chatbot matching words, Hindi words | `supabase/functions/chat/bot.ts` (`WORDS`, `SYNONYMS`) |
| Wording of opportunity emails | `src/finder/drafts.js` |
| Columns in the Opportunities CSV | `src/finder/opportunityData.js` → `opportunityColumns` |
| Outreach messages | `src/outreach/sequences.js` |
| Landing page text and headline test | `src/marketing/schoolsContent.js` |
| Sidebar pages and order | `src/components/Layout.jsx` → `NAV` (`admin: true` = admins only; also wrap the route in `<AdminOnly>` in `App.jsx` — a test checks this) |
| Which function actions are admin-only | `ADMIN_ACTIONS` in `supabase/functions/finder/index.ts` and `autopilot/index.ts` |
| Advice on Email performance | `src/lib/emailStats.js` → `emailHints` |
| Kinds of organisations OpenStreetMap searches (schools, hospitals…) | `supabase/functions/finder/prospects.ts` → `OSM_KINDS` (and the same words in `src/finder/setupPlan.js`) |
| The "Is everything working?" checks | `src/pages/GetStarted.jsx` → `buildStatus` |

---

## 8. Detailed guides

| Guide | Covers |
|---|---|
| [`SETUP-FINDER.md`](SETUP-FINDER.md) | Opportunity Finder, Brevo email, call booking, alerts |
| [`SETUP-AUTOPILOT.md`](SETUP-AUTOPILOT.md) | Autopilot AI sales bot, free AI models (Ollama / Groq), reply emails |
| [`SETUP-CLIENT-FINDER.md`](SETUP-CLIENT-FINDER.md) | Find clients: Google Maps, Hunter.io email checks |
| [`CLIENT-SOURCES.md`](CLIENT-SOURCES.md) | Every client source (Maps, Serper, Apollo, jobs, tenders, CSV import) and how to connect it |
| [`SETUP-CHANNELS.md`](SETUP-CHANNELS.md) | Messenger, Instagram, WhatsApp, Google Calendar |
| [`UPDATE-BATCH1.md`](UPDATE-BATCH1.md) | Tender PDFs, deadlines, AI double-check, proposals, daily / weekly emails |
| [`UPDATE-BATCH2.md`](UPDATE-BATCH2.md) | Contact-only results, free OpenStreetMap client search, Get started, Sources page, Bot knowledge tabs |
| [`UPDATE-BATCH3.md`](UPDATE-BATCH3.md) | Security hardening, chatbot spam limits, tests, two contact-detection fixes |
| [`UPDATE-BATCH4.md`](UPDATE-BATCH4.md) | Team roles, lead sharing, bulk actions, email performance |

---

## 9. Before going live

1. **Offerings**: rewrite the starter offerings with real details. Add a price range only if you want the bot to share it.
2. **Bot knowledge**: set your contact phone / email and greeting, **check the starter FAQs** and change them to match how PlinkMind works. Add more, written the way a customer would ask.
3. **Events**: add upcoming expos, demos and webinars with registration links.
4. **Test** at `/chat` as a school, a hospital and a builder, and check that the Leads page fills in.
5. **Autopilot**: start in **test mode** (Bot knowledge → Autopilot → test email) so every bot email comes to you first.

### How the chatbot answers

| Visitor does | Bot does |
|---|---|
| Opens the chat | Greeting + buttons for each offering, events, talk to team |
| Taps an offering or types e.g. "school VR lab" | Explains it and saves the interest on a lead |
| Taps **Book a demo** | Asks name → phone / email → organisation & city → time. Lead moves to **Demo booked** |
| Asks about events | Lists upcoming events and links the lead to one |
| Asks about price | Shows your price range, or offers a call back |
| Asks something in your FAQs | Replies with your answer (English and Hinglish, e.g. "hospital ke liye kitna cost hoga?") |
| Types "talk to a person" | Hands the chat to your team (shows as **Human** in the Inbox) |

Every phone number or email a visitor types is saved, and each lead gets a score from 0–100.
