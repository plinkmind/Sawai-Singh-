# Changelog

How to install an update: [docs/UPGRADE.md](docs/UPGRADE.md).

## 2.6 — clients work with your AI and start by themselves (December 2026)

Run `037_shared_ai.sql` in the SQL Editor, then redeploy all five functions and publish the website.

- **Your AI for every company.** A company without its own AI uses the one saved in your own Bot knowledge → Autopilot. It never sees the key, address or model. A company that adds its own AI uses that instead.
- **A daily limit per company** (300 requests, changeable; Settings → Companies → AI). Searching uses at most 70% of it, so the chatbot and replies always have some left. At the limit, new buyers wait until the next day instead of being emailed unchecked.
- **Three things to set up.** Business profile now asks for the website, what they sell, and Brevo. The Brevo key and sender are checked before saving, with plain instructions when something is wrong.
- **Automatic start.** When all three are done, the agents and the Autopilot switch on, once. If the company pauses or stops them, they stay that way. Companies created before this update are not started automatically.
- **Replies.** If your own company has a Brevo reply domain connected, new companies use it, so the bot reads their clients' answers. Otherwise they need Gmail or their own reply domain.
- **Settings → Companies** shows what each company still has to set up and how much AI it used today.

## 2.5 — only important opportunities, and feedback from clients (December 2026)

Run `036_feedback_quality.sql` in the SQL Editor, then redeploy **finder** and **notify**, and publish the website.

**Only important opportunities**
- A match now needs a real product term ("VR lab", "drone survey", "360 tour"). Everyday words such as "school", "hospital", "property" or "army" only support a match; on their own they no longer make one.
- Words found in any news story ("budget", "contract", "challenge", "agency", "proposal") no longer count as "wants to buy". Without a real buying signal (a tender, RFP, quotation or a direct request) an item scores at most 40.
- News, launches, events, awards, finished contracts, jobs, courses and admissions are pushed down hard.
- With an AI connected, an item is saved only when the AI calls it a good fit (a "maybe" only for a tender or RFP). Items the AI had no time for are checked on the next run instead of being saved unchecked, as happened before. Rejected items are remembered as "Not relevant", so they are never checked or paid for twice.
- Without an AI, an item needs a clear buying signal and a high score.
- Tenders whose closing date has passed are skipped.
- Minimum match: 35 → 55. The Sales Manager's advice stays between 45 and 75.
- The AI screening is stricter: news, policy, finished projects, expired tenders and competitors are "no"; when unsure it says "maybe".
- One-time tidy: opportunities saved under the old rules with no buying signal (or a weak match) that nobody worked on move to **Not relevant**. Nothing is deleted: select them there and use **Move back to New**.
- **Organisations** has its own tab: New shows only people asking to buy; organisations found by Organisation searches are listed separately.

**Feedback from your clients**
- Every user of every company has a **Feedback** button in the top bar: Idea, Problem, Question or Praise, an optional 1–5 rating, and the page they were on.
- You get each one at once as an alert in your dashboard and an email to your alert emails (Bot knowledge → Email & alerts).
- **Settings → Feedback** (owner only) lists every company's feedback with filters and the average rating. Mark it Read, Planned or Done, and answer. The company sees your answer in its Feedback window and gets an alert.
- Companies only see their own feedback; writing goes through the server, which checks who is sending and limits it to 30 a day per company.

**Fixes**
- New customer companies no longer start with PlinkMind's description, website and chatbot greeting ("Welcome to PlinkMind…"). Companies created earlier are corrected by the migration; your own company keeps its text.
- Dialogs are announced to screen readers and their close button has a label.
- Basic browser protections on every page (Netlify and Vercel).
- Removed the unused Get Started page. Old update notes, the first setup guides and old check queries moved to `docs/archive/`.

## 2.3 — converted leads, not just opportunities (December 2026)

Run `035_small_runs.sql` in the SQL Editor, then redeploy **autopilot**, **finder** and **notify**.

**Short emails that get replies**
- First emails are about 60–80 words: their name, one line about them, one line on the result we give, one clear ask, and a **Chat with <your bot>** button (no long links in the text).
- Greeting uses a real first name ("Dear Anita,"), otherwise "Dear Sir/Madam," — never "Dear Info,".
- Follow-ups are one or two lines, each with a different reason to reply; the third closes politely.

**The AI acts as sales manager before each email**
- It judges whether the organisation is a real buyer (not a competitor, a job post, news, a portal or an unrelated business) and rates the fit 0–100. Below **AI buyer check** (Bot knowledge → Autopilot, default 40; 0 = off) no email is sent; the opportunity goes to Waste with the reason, and **They are a buyer — email them** sends it back.
- Opportunities the Opportunity Finder's AI already rated "not a fit" are not emailed; ones it rated "good fit" skip the second check.

**Genuine contacts only**
- No emails to no-reply, HR/careers, billing, legal or press inboxes, or to the portal's own address (GeM, IndiaMART, JustDial, freelancer and job sites…). Tenders still become bid leads and phone numbers still become call leads; the rest are marked "find the buyer's contact".

**Sales Manager: the funnel and what blocks it**
- Every review shows found → with email → emailed → replied → interested → meetings for the last 30 days.
- New first item: **clients who want to talk** in the last 24 hours, with their phone numbers.
- Raises the blockers that stop leads: Autopilot off, test mode on, the bot not able to read replies (Brevo without the reply domain and not Gmail), no AI connected, a queue far above the daily limit, many emails and no replies (spam), many portal-only contacts.

**Web Scout and Opportunity Finder**
- Smaller, more frequent runs (Web Scout every 30 minutes, Opportunity Finder every 20), and every source, search and contact lookup is marked as tried before it starts, so one slow item can never stop the agent again.

## 2.0 — ready for clients (November 2026)

**Install and security**
- One-command schedule: `select plinkmind_schedule(url, secret)` stores the project address and `CRON_SECRET` encrypted in Supabase Vault (`030_schedule_setup.sql`). The old schedule files (006, 011, 014, 024), which needed the secret written into them, are removed. `plinkmind_schedule_status()` shows whether the schedule works.
- `supabase/install.sql`: the whole database for a new installation in one file (generated from the migrations; a test installs it on a fresh database).
- Each company can send email through its own Brevo account (Settings → Bot knowledge → Email & calls); the server key is the fallback.

**Agents: reliable on Supabase's limits**
- One clock per run: every slow step starts only if it can finish before Supabase's time limit; the rest runs next time. `FUNCTION_WALL_SECONDS=400` on paid plans.
- Web Scout and Opportunity Finder never run at the same time (they share one function's memory); the same for Sales Rep and Lead Qualification (`029_one_at_a_time.sql`).
- Lighter reading: capped page, feed, API and PDF sizes; first 5 PDF pages only; 4 sources at a time.
- A stopped run is reported within 7 minutes with the real reason (time, CPU or memory) and what it was reading.
- The end-to-end test covers all nine agents and the pairing.

**For any business, not one**
- Removed the VR-for-schools landing page, article, A/B headline test and the manual outreach templates written for school principals. Insights now covers sources, the chat funnel, lead sources and a general weekly review.
- Email drafts, Google Alerts ideas and calendar invites use the company's own name, website and offerings; nothing falls back to PlinkMind's.
- An offering in a category the app doesn't know gets no guessed customers; the app asks for "Who buys it" instead.
- Generic examples and placeholders throughout; more offering categories.

**Project**
- Documentation in one README and `docs/` (install, upgrade, agents, finding buyers, Autopilot, channels) instead of twelve separate guides.
- `npm run check:functions` type-checks the five functions with Deno, as Supabase does; GitHub runs it on every push.
- Removed unused files: two old pages, the Netlify config (the app runs on Vercel), old verification SQL.

## 1.6 — November 2026

- **Automatic lists from your offerings**: organisation searches build and maintain themselves from each offering's customers and the market.
- **Business directories** in 6 countries, and a country choice for map searches; phone numbers in any country's format.
- **Health Monitor** (9th agent): checks the app every 6 hours, fixes safe problems, reports the rest; watches where the chatbot loses visitors and how every agent is working.
- **Clear data** (admins), **Automation for admins only**.
- **Chatbot**: keeps the conversation going after booking, moves an existing call instead of booking twice, AI-led conversations, comes back when the team doesn't answer, no dead end after an error.
- **Opportunities**: filters and search run over all opportunities, with Show more.
- **Sales Manager** and **Assistant** agents (daily WhatsApp summary).
- **Automation** as its own menu item with source cards; platforms with your own API key.
- **Discovery** that finds buyers: buying-intent searches by country, the contact lookup as a separate step.

## 1.5 — many companies, AI agents, website reading

Organisations (every row belongs to one), the agent task queue with the orchestrator, website reading into a business profile and ideal customer profile.

## 1.4 — team roles

Admin and Rep roles, lead sharing, bulk actions, email performance report, invitation links.

## 1.3 — security

Per-IP limits on the public chatbot, locked-down function access, tests.

## 1.2 — contacts and free search

Results kept only with a contact, free OpenStreetMap organisation search, contact rule.

## 1.1 — advanced features

AI fit check, deadlines, hot/warm/cold leads with next steps, email tracking, daily check and Monday report.

## 1.0

Leads pipeline, chatbot with call booking, Opportunity Finder, Autopilot emails, WhatsApp, Messenger, Instagram and Google Calendar.
