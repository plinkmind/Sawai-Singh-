# Changelog

How to install an update: [docs/UPGRADE.md](docs/UPGRADE.md).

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
