# PlinkMind Sales

An AI sales team that works 24/7: it finds buyers for what a company sells, contacts them, answers them on the website, WhatsApp, Messenger and Instagram, books calls, and reports what happened, without anyone having to set up searches by hand.

Built on **React + Vite** (the app) and **Supabase** (database, logins and five Edge Functions). One installation serves many companies: each sign-up gets its own private organisation.

---

## What it does

| | |
|---|---|
| **Finds buyers** | From each offering and the target market, it builds its own searches: tenders, requests for quotation, "looking for…" posts, news (Opportunity Finder). It also lists organisations that buy that kind of thing, from business directories (Yellow Pages, Yelp, Yell, Gelbe Seiten, True Local…), maps and Apollo, and reads each one's own website for an official email and phone (Web Scout). |
| **Contacts them** | Autopilot emails strong matches with a checked address, answers replies, offers call times and books the call. Anyone who says no is never emailed again. |
| **Talks to visitors** | The chatbot (website widget, WhatsApp, Messenger, Instagram) answers questions, takes details and books or moves calls. With an AI model connected, the AI leads the conversation. |
| **Keeps the team informed** | Alerts for booked calls, reminders before calls, a daily WhatsApp summary, a daily check email and a Monday report. |
| **Looks after itself** | Nine agents run on a schedule. The Health Monitor checks the whole app every 6 hours, fixes safe problems by itself and reports the rest. |

### The nine agents

| Agent | Every | Job |
|---|---|---|
| Master Orchestrator | 7 days | Reads the company website and keeps the business profile up to date; plans and hands out every other agent's work |
| Opportunity Finder | hour | Reads the sources and keeps what matches the offerings |
| Web Scout | hour | Runs the organisation searches and finds official contacts |
| Lead Qualification | 3 hours | Marks leads hot, warm or cold with a next step |
| AI Sales Representative | 15 min | Autopilot: first emails, replies, follow-ups |
| Meeting Scheduler | 5 min | Call reminders for the team |
| Sales Manager | 4 hours | Reviews the pipeline and the other agents; pauses what never works |
| Assistant | 30 min | The daily WhatsApp / email summary |
| Health Monitor | 6 hours | Checks the app, fixes safe problems, reports the rest |

Details, limits and troubleshooting: [docs/AGENTS.md](docs/AGENTS.md).

---

## Documentation

| Guide | For |
|---|---|
| [docs/INSTALL.md](docs/INSTALL.md) | A new installation, step by step (about an hour) |
| [docs/UPGRADE.md](docs/UPGRADE.md) | Updating an installation that is already running |
| [docs/AGENTS.md](docs/AGENTS.md) | How the agents run, Supabase's limits, checking that everything works |
| [docs/FINDING-BUYERS.md](docs/FINDING-BUYERS.md) | Sources, organisation searches, business directories, keys (Serper, Apollo, Hunter, Google) |
| [docs/AUTOPILOT.md](docs/AUTOPILOT.md) | Automatic emails, the AI model, replies |
| [docs/CHANNELS.md](docs/CHANNELS.md) | WhatsApp, Messenger, Instagram, Google Calendar |
| [CHANGELOG.md](CHANGELOG.md) | What changed, release by release |

---

## Project structure

```
.
├── index.html, vite.config.js      the app's entry and build settings
├── vercel.json                     page routing on Vercel
├── public/                         icons, manifest, service worker, widget.js (the website chat button)
├── src/
│   ├── App.jsx, main.jsx           routes and start-up
│   ├── pages/                      one file per screen (Dashboard, Opportunities, Leads, Automation, Settings…)
│   ├── components/                 shared pieces (layout, settings panels, Health Monitor, Manager & Assistant)
│   ├── finder/                     the source catalogue, platforms, directories, email drafts, setup plan
│   └── lib/                        Supabase client, team and roles, CSV, filters
├── supabase/
│   ├── install.sql                 the complete database for a NEW installation (generated)
│   ├── migrations/                 the same database, one change per file, in order (for upgrades)
│   └── functions/
│       ├── _shared/                code used by several functions; copied into each by `npm run sync:shared`
│       ├── chat/                   chatbot: website, WhatsApp, Messenger, Instagram; call booking
│       ├── finder/                 Opportunity Finder and Web Scout: sources, matching, organisation searches, directories
│       ├── autopilot/              AI Sales Representative and Lead Qualification: emails, replies, scoring
│       ├── notify/                 alerts, reminders, reports, Sales Manager, Assistant, Health Monitor
│       └── orchestrator/           plans and hands out every agent task; reads the company website
├── scripts/
│   ├── sync-shared.mjs             copies _shared/ into each function (run after editing _shared)
│   ├── build-install-sql.mjs       rebuilds supabase/install.sql from the migrations
│   └── check-functions.mjs         type-checks the functions with Deno, as Supabase does
├── tests/                          unit tests, database tests (real SQL in PGlite) and an end-to-end test
└── docs/                           the guides above
```

---

## Develop

Needs Node 22.18 or newer.

```bash
cp .env.example .env        # your Supabase URL and anon key
npm install
npm run dev                 # http://localhost:5173 (the chatbot is at /chat)
```

| Command | Does |
|---|---|
| `npm run check` | Shared files in sync, install.sql up to date, all tests, production build |
| `npm run check:functions` | Type-checks the five functions with Deno (needs Deno) |
| `npm run test:e2e` | Real Postgres + PostgREST + the functions under Deno (see the top of `tests/e2e/run.mjs`) |
| `npm run sync:shared` | After editing anything in `supabase/functions/_shared/` |
| `npm run build:install` | After adding or changing a migration |

GitHub runs `npm run check` and `npm run check:functions` on every push (`.github/workflows/check.yml`). A red ✗ means: don't deploy that commit.

**Never commit secrets.** `.env` is ignored by Git. The schedule secret is stored in Supabase Vault (docs/INSTALL.md, step 5), not in any file.
