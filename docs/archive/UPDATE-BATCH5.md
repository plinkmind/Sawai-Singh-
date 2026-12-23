# Update: Batch 5 — many customers, six AI agents, website intelligence (about 30 minutes)

Do **Batch 4 first** if you haven't ([`UPDATE-BATCH4.md`](UPDATE-BATCH4.md)).

This is the foundation of the autonomous platform (phases 1–3 of the plan). Your existing data, logins,
widget and settings are kept: everything you have today becomes your **first organisation**.

## What's new

| Feature | Where |
| --- | --- |
| **Many customers in one app.** Every row belongs to an organisation; a signed-in person only ever sees their own organisation's data. Enforced by the database and by the functions. | Everywhere |
| **Create account.** A new person who registers gets their own organisation and is its Admin. People you invite on the Team page join *your* organisation. | Sign-in page |
| **AI Agents page**: six agents with their real status, current task and source, what they found, tasks done, last activity, errors; **Start / Pause / Stop**; per-agent pause and "Run now"; a live activity log | Sidebar → Overview → **AI Agents** |
| **Your business**: connect your website; it is read (robots.txt respected) into a business profile and an ideal customer profile, re-read weekly. A new organisation with nothing set up gets its Offerings and Find-clients searches from it. | AI Agents page |
| **Orchestrator**: one schedule plans the work per organisation, hands it to the right function, retries failures and takes back tasks whose worker died. Replaces the three old schedules. | Background |
| **Organisation key** in the widget code and the Meta webhook address, so each customer's chats reach them. Your current widget (no key) keeps working for your first organisation. | Website widget, Bot knowledge → Channels |

**What each agent does today.** Honest mapping, so the page never shows invented work:

| Agent | Real work it runs now | Arrives in a later batch |
| --- | --- | --- |
| Master Orchestrator | plans, dispatches, retries, recovers; reads your website | — |
| Web Scout | your Find-clients searches (OpenStreetMap, Google Maps, Serper, Apollo) | licensed connectors (LinkedIn, Crunchbase, IndiaMART…) |
| Opportunity Finder | your Sources scan (tenders, news, platforms, APIs) with the contact rule and AI fit check | richer buying-signal detection |
| Lead Qualification | hot / warm / cold + next step for every open lead | the 0–100 score with reasons, duplicate and identity checks |
| AI Sales Representative | Autopilot: first emails, follow-ups, replies. **Only when Autopilot is switched on** — starting the agents never starts emailing by itself | answers grounded in the website knowledge base, configurable sequences, Gmail / Outlook sign-in |
| Meeting Scheduler | reminders before booked calls | calendar-confirmed slots, Outlook |

---

## Step 1 — Database (5 min)

Supabase → **SQL Editor**. Run each file, in this order:

1. `supabase/migrations/022_organizations.sql`
2. `supabase/migrations/023_agents.sql`

Then run `supabase/checks/verify_batch5.sql`. Every row should say **ok = true**.

> ⚠️ Do **Step 2 straight after Step 1**. Between the two, the old functions still run against the new
> database: the chatbot keeps working, but a finder run in those minutes will fail (it simply runs again later).

> From now on the old files **001–021 refuse to run** ("This file is for installs before organisations").
> That is on purpose: they would re-open access between organisations.

## Step 2 — Deploy the five functions (10 min)

```bash
supabase functions deploy chat --no-verify-jwt
supabase functions deploy finder --no-verify-jwt
supabase functions deploy notify --no-verify-jwt
supabase functions deploy autopilot --no-verify-jwt
supabase functions deploy orchestrator --no-verify-jwt     # new
```

**In the browser editor instead:** each function has new files — add them all, same names:

| Function | Files |
| --- | --- |
| `chat` | `index.ts`, `bot.ts`, `ai.ts`, `extras.ts`, `channels.ts`, `security.ts`, **`tenant.ts`** |
| `finder` | as before + **`tenant.ts`**, **`tasks.ts`** |
| `notify` | `index.ts`, `security.ts`, **`tenant.ts`**, **`tasks.ts`** |
| `autopilot` | as before + **`tenant.ts`**, **`tasks.ts`** |
| `orchestrator` (new, Verify JWT **off**) | `index.ts`, `website.ts`, `ai.ts`, `security.ts`, `tenant.ts`, `tasks.ts` |

No new secrets. `CRON_SECRET` must exist (it already does if your schedules work): the agents use it to call each other.

## Step 3 — Deploy the app (2 min)

Push the code (Vercel / Netlify rebuilds), or `npm run build` and upload `dist`.

## Step 4 — Check it before switching the schedule (5 min)

1. Sign in. Sidebar → **AI Agents**. Your first organisation shows **Running** (it was already live).
2. Press **Run now** on *Meeting Scheduler*. Within a few seconds "Tasks done" goes up by one.
   If you get an error instead, stop here and keep the old schedules (nothing else has changed for you).
3. Enter your website under **Your business** → **Read my website**. In about a minute the profile appears
   and the Activity list says how many pages were read.

## Step 5 — Switch the schedule (2 min)

Open `supabase/migrations/024_orchestrator_schedule.sql`, replace `YOUR-PROJECT-REF` and `YOUR-CRON-SECRET`
(same values as in your old schedule files), run it. It removes the finder / autopilot / reminders schedules and
adds one that calls the orchestrator every 2 minutes. The daily to-do email and Monday report stay as they are.

Within 5 minutes every agent on the AI Agents page shows a recent "Last activity".

**To go back:** run `006_schedule.sql` and `011_autopilot_schedule.sql` again, then
`select cron.unschedule('plinkmind-orchestrator');`. The functions still accept the old schedule calls.

## Step 6 — Only if you want other companies to register

Supabase → Authentication → **Sign In / Providers**:

- turn **on** "Allow new users to sign up"
- keep **"Confirm email" on** (required: it is what stops someone registering with another person's address)

Leave sign-ups off and nothing changes for you: only people you invite get in.
Add people to *your* team from the **Team page** (not Supabase → Add user: that would give them their own organisation).

Each new customer then: registers → AI Agents → enters their website → **Start AI agents**.
Their widget code (with their key) is on **Website widget**.

---

## Good to know

- **Start doesn't mean "send emails".** The Sales Representative shows *Waiting — emailing is switched off* until
  that organisation turns on Autopilot and its sender address works. Everything else runs.
- **Pause** keeps queued work; **Stop** drops it. A task that is running finishes its current step first
  (an email being sent is not cut in half).
- **Statuses**: *Working* = a task is running now; *Active* = healthy and on schedule; *Waiting* = something is
  missing (the card says what); *Error* = the last task failed three times (the card shows the error; it tries
  again at its next scheduled time); *Idle* / *Paused* = not running.
- **Website reading without an AI model** is a basic one (titles, headings, descriptions, structured data).
  Connect a model in Bot knowledge → Autopilot (any OpenAI-compatible address, including OpenAI) for industry,
  decision-makers and buying signals. A price is only ever kept if the same number is on the website.
- A website built entirely with JavaScript may show very little text to read; the page says so.

## Limits you should know about (later batches)

- **Email is still sent through the one Brevo account of the app.** Every organisation's sender address must be
  verified in that Brevo account, and the daily limit is per organisation. Per-customer Gmail / Outlook sign-in is phase 7.
- **LinkedIn, Upwork, Crunchbase, IndiaMART, Magicbricks, 99acres, Practo…** have no free open API and do not
  allow automatic reading. They need licensed access or an official partner API and will be built as connectors
  that show their true connection state. Nothing pretends to be connected today.
- **News and tender searches are tuned for India.** The marketing pages (`/schools`, `/vr-lab-for-schools`) and the
  Outreach sequences are still PlinkMind's own content.
- The app is still Vite + React + Supabase Edge Functions (the stack was kept on purpose; no Python, Redis or Next.js).

## For developers

- `npm run check` now also runs the SQL files on a real Postgres engine (PGlite): data kept, isolation, queue.
- `npm run test:e2e` runs real Postgres + PostgREST + the five functions under Deno
  (needs `PG_MODULE`, `POSTGREST` and `DENO` — see the top of `tests/e2e/run.mjs`).
- Edge functions: always use `db` (the organisation-scoped client from `_shared/tenant.ts`). Using an organisation
  table outside `runAsOrg` throws. A new table with `org_id` must be added to `TENANT_TABLES` (a test checks this).
