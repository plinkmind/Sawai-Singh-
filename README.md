# PlinkMind Sales — sales & marketing app with PlinkMind's own chatbot (internal)

**No paid AI, no API key, nothing to buy.** The chatbot is PlinkMind's own logic, running inside your Supabase project. Supabase and Netlify free plans are enough to start.

What you get:

- **Website chatbot** for plinkmind.world: greets visitors with tap-able buttons for each offering, answers FAQs, explains offerings, shows upcoming events, books demos, takes call-back requests, and collects name, phone/email, organisation and city. It understands simple English and Hinglish (e.g. "hospital ke liye kitna cost hoga?").
- **Inbox**: see every chat live, click **Take over** to reply yourself, **Give back to bot** when done.
- **Leads pipeline** (New → Qualified → Demo booked → Proposal → Won / Lost), filled automatically by the bot, with drag-and-drop and CSV export.
- **Offerings, Events and Bot knowledge** pages: whatever you write here is what the bot says.
- **Sales dashboard**: chats, leads, demos, won revenue, open pipeline, hot leads, leads by offering.

---

## How the bot works

| Visitor does | Bot does |
|---|---|
| Opens the chat | Shows your greeting + buttons for every offering, events, talk to team |
| Taps an offering, or types e.g. "school VR lab" | Explains that offering (description, best for, uses, price if you set one) and saves the interest on a lead |
| Taps **Book a demo** | Asks name → phone/email → organisation & city → preferred time. Lead moves to **Demo booked** |
| Asks about events / taps **Join: ‹event›** | Lists upcoming events, collects details, links the lead to the event |
| Asks about price | Shows your price range, or offers a call back for a custom quote |
| Asks a question in your FAQs | Replies with your FAQ answer |
| Types "talk to a person" | Hands the chat to your team (shows as **Human** in the Inbox) |
| Types something it doesn't understand twice | Offers to connect them to your team |

Every phone number or email a visitor types is saved automatically. Each lead gets a score (0–100) based on what's known: interest, name, contact, organisation, event, demo booked.

**To make the bot smarter:** add more FAQs (write the question the way a customer would type it), and use words customers use in each offering's *Description*, *Use cases* and *Best for*. Matching words in `supabase/functions/chat/bot.ts` (the `WORDS` and `SYNONYMS` lists) can be extended too, e.g. add Hindi words.

---

## Project structure

```
plinkmind-sales/
├── index.html, netlify.toml, .env.example
├── public/widget.js                    # the script you paste on plinkmind.world
├── src/
│   ├── lib/supabase.js
│   ├── components/  Layout, Modal, CrudPage
│   └── pages/       Login, Dashboard, Inbox, Leads, Offerings, Events,
│                    Knowledge, WidgetSetup, ChatWidget (public /chat page)
└── supabase/
    ├── migrations/001_init.sql         # tables, security, starter offerings
    ├── migrations/002_builtin_bot.sql  # bot memory, buttons, starter FAQs
    ├── migrations/003_outreach.sql     # prospects + outreach log
    ├── migrations/004_insights.sql     # page views, weekly reviews, insights() report
    ├── migrations/005_finder_calls.sql # opportunities, sources, calls, alerts, email log
    ├── migrations/006_schedule.sql     # runs finder every 3 h + call reminders (edit placeholders)
    ├── migrations/007_auto_sources.sql # finder builds its own searches from Offerings
    ├── migrations/008_connectors.sql   # platform connectors (iDEX, tender portals), website import, auto leads
    ├── migrations/009_api_sources.sql  # API sources + server-only API key storage
    ├── migrations/010_autopilot.sql    # AI sales bot: bot status, email conversations, Waste, AI settings
    ├── migrations/011_autopilot_schedule.sql # runs the bot every 15 min (edit placeholders)
    ├── migrations/012_delete_opportunities.sql # bulk delete on Opportunities
    ├── migrations/013_advanced.sql     # AI fit, deadlines, lead temperature, next steps, tracking, scoreboard
    ├── migrations/014_advanced_schedule.sql # daily to-do email + Monday report (edit placeholders)
    ├── migrations/015_channels.sql     # Messenger, Instagram, WhatsApp, Google Calendar
    ├── migrations/016_client_finder.sql # Find clients: verified organisations (Google Maps + website + Hunter)
    ├── migrations/017_more_sources.sql # Serper Maps, Apollo decision makers, CSV import
    ├── functions/autopilot/            # AI sales bot (index.ts, brain.ts, ai.ts, extras.ts)
    ├── functions/finder/               # Opportunity Finder + Find clients (index.ts, feeds.ts, match.ts, auto.ts, web.ts, api.ts, smart.ts, ai.ts, prospects.ts)
    ├── functions/notify/               # Brevo email + call reminders
    └── functions/chat/
        ├── index.ts                    # receives messages, saves chats & leads
        ├── bot.ts                      # PlinkMind's chatbot brain (edit freely)
        ├── ai.ts                       # optional AI model (Groq / Ollama…) for questions bot.ts doesn't understand
        ├── extras.ts                   # calendar invites, meeting links, Google Calendar
        └── channels.ts                 # Messenger, Instagram and WhatsApp (Meta webhooks + sending)
```

---

## Setup (all free)

### 1. Supabase project
1. Create a free project at supabase.com.
2. **SQL Editor** → paste `supabase/migrations/001_init.sql` → **Run**.
3. **SQL Editor** → paste `supabase/migrations/002_builtin_bot.sql` → **Run**.
   Then the same for `supabase/migrations/003_outreach.sql` (Outreach page)
   and `supabase/migrations/004_insights.sql` (Insights page), in that order.
4. **Authentication → Sign In / Providers**: turn **off** "Allow new users to sign up".
5. **Authentication → Users → Add user**: create a login for each team member.
6. **Project Settings → API**: copy the **Project URL** and the **anon / publishable key**.

### 2. Deploy the chat function (no API key needed)

**Option A: in the browser (easiest)**
1. Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Name it exactly `chat`.
3. Create two files in the editor, `index.ts` and `bot.ts`, and paste the contents of the files with the same names from `supabase/functions/chat/`.
4. Deploy, then open the function's **Settings** and turn **off "Verify JWT"** (website visitors aren't logged in). Save.

**Option B: with the Supabase CLI**
```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase functions deploy chat --no-verify-jwt
```

Turning off JWT is safe here: the function only accepts chat messages and never exposes your tables. It also limits each visitor to 10 messages a minute.

### 3. Run locally
```bash
cp .env.example .env      # paste your Supabase URL and key
npm install
npm run dev
```
Open http://localhost:5173 and sign in. Open http://localhost:5173/chat to talk to the bot.

### 4. Deploy to Vercel (free)
1. Push this folder to GitHub, then in Vercel **Add New → Project** and import it (Vite is detected; `vercel.json` handles page routing).
2. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under **Environment Variables**, then deploy.

### Or deploy to Netlify (free)
1. Push this folder to GitHub, then **Add new site → Import from Git** in Netlify (build settings come from `netlify.toml`).
2. **Site configuration → Environment variables**: add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
3. Deploy.

### 5. Put the chatbot on plinkmind.world
In the app, open **Website widget**, copy the one-line script, and paste it before `</body>` on your website.

---

## Opportunity Finder, Calls & Alerts

Finds public needs and tenders that match your offerings (Google Alerts, RSS feeds, Freelancer.com), lets you email them in one click (Brevo), the chatbot books real call times, and your team gets email + in-app alerts. **Setup steps: see `SETUP-FINDER.md`.**

## All client sources

Google Maps, Serper, Apollo.io, CSV import (Sales Navigator / events), Google Jobs (Indeed, Wellfound…), web & news search, tenders, iDEX, IndiaMART, Messenger/Instagram/WhatsApp. **Overview: see `CLIENT-SOURCES.md`.**

## Find clients — verified organisations

Search "CBSE schools in Jaipur": real organisations from Google Maps, official emails from their own websites (or Hunter.io), every email checked, and Autopilot introduces PlinkMind to the verified ones. **Setup: see `SETUP-CLIENT-FINDER.md`.**

## Messenger, Instagram, WhatsApp & Google Calendar (batch 2)

The same bot answers on your Facebook Page, Instagram and WhatsApp; booked calls go to Google Calendar. **Setup: see `SETUP-CHANNELS.md`.**

## Advanced features (batch 1)

Tender PDF reading, deadlines, AI double-check, Save to PlinkMind button, proposals, hot/warm/cold leads, next steps, daily and weekly emails, source scoreboard, open tracking, installable app. **Setup: see `UPDATE-BATCH1.md`.**

## Autopilot — AI sales bot

Emails every opportunity with match ≥ 50% that has a published email, talks with them (AI model or simple rules), books calls, puts interested people in **Leads** with an alert, and moves "no" / no reply to **Waste**. Works with a free Ollama model or no AI at all. **Setup steps: see `SETUP-AUTOPILOT.md`.**

## Marketing pages and outreach

- **`/schools`** and **`/vr-lab-for-schools`**: public landing page and SEO article for schools, with the chatbot and the free toolkit form (downloads become leads). Edit their text in `src/marketing/schoolsContent.js`.
- **Outreach** (sidebar): Phase 3 sequences for principals (A), coordinators (B) and school groups (C).
  1. Add a prospect with a true personal hook. The role picks the sequence.
  2. Each day, open **Today**: copy the ready message, send it yourself (email, LinkedIn, or WhatsApp if they gave you their number), then click **Mark sent**. The next message is scheduled automatically.
  3. When they reply, click **They replied**: they're added to the Leads pipeline as Qualified.
  4. If anyone says no, click **Opted out**: they never appear again.
- **Insights** (sidebar): the Phase 4 feedback loop — funnel (visitors → leads → demos → won), where leads come from, the landing headline A/B test with a winner check, outreach reply rates, automatic "what to fix next" hints, and the Monday weekly review checklist.
- **Headline A/B test**: each `/schools` visitor sees headline A, B or C (set in `schoolsContent.js`). Preview one with `/schools?v=b` (previews aren't counted). When Insights names a winner, put it in `hero.headline` and set `AB_TEST_ON = false`.
- Links in messages carry a tracking ref (`?ref=seq-a`), so leads who chat or download the toolkit from them are saved with source *outreach*.
- Edit message wording in `src/outreach/sequences.js`. Set `SITE_URL` there if your public pages live on another domain.

## Before going live
1. **Offerings**: rewrite the five starter offerings with real details. Add a price range only if you want the bot to share it.
2. **Bot knowledge**: set your contact phone/email and greeting, then **check the starter FAQs** and change them to match how PlinkMind actually works. Add more.
3. **Events**: add upcoming expos, demos and webinars with registration links.
4. Test at `/chat` as a school, a hospital and a builder; check the Leads page fills in.

## Smarter replies (optional AI)
Set an AI model in **Bot knowledge → Autopilot** (Ollama, or any OpenAI-compatible service). The website chatbot then answers questions it doesn't understand from your Offerings and FAQs, and the Autopilot writes its email replies with it. See `SETUP-AUTOPILOT.md`.
