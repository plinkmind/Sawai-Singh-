# The agents: how they run, and how to check them

## How work is planned and done

Every 2 minutes the schedule (`plinkmind_schedule`, see [INSTALL.md](INSTALL.md) step 5) calls the **orchestrator**. For each organisation whose agents are started, it:

1. **Plans**: queues each agent's task when it is due (its interval is set on its card in **Automation → Agents**).
2. **Hands out** queued tasks to the function that does them: `finder` (Opportunity Finder, Web Scout), `autopilot` (Sales Rep, Lead Qualification), `notify` (Meeting Scheduler, Sales Manager, Assistant, Health Monitor), and itself (website analysis).
3. **Recovers**: a task that has been silent for 7 minutes was stopped by Supabase. It is retried after 2 minutes, then 4; after the third attempt it is marked failed and the card shows the reason.

**Run now** on a card queues a task at once. **Pause** on a card skips that agent; **Stop** on the Automation page stops them all.

## Supabase's limits, and how the agents stay inside them

An Edge Function worker gets **2 s of CPU per request, 256 MB of memory, and 150 s from its start on the Free plan (400 s on paid plans)**. A worker can serve several requests, so they share these.

- **One clock per run** (`_shared/deadline.ts`): every slow step (reading a source, a PDF, a website, asking the AI, an organisation search, an email) starts only if there's time left to finish and report. What doesn't fit is done on the next run; nothing is lost. On a paid plan, set the secret `FUNCTION_WALL_SECONDS=400` so runs do more.
- **Heavy pairs take turns** (`029_one_at_a_time.sql`): Web Scout and Opportunity Finder share the `finder` function and never run at the same time; the same for Sales Rep and Lead Qualification (`autopilot`). The second waits for the first, without using up an attempt.
- **Light reading**: pages stop downloading at 1.5 MB, feeds and APIs over 3 MB are refused, tender PDFs over 2.5 MB are skipped, and only their first 5 pages are read (at most 3 PDFs per run). Sources are read 4 at a time, 24 per run.
- **Clear reasons**: when Supabase stops a worker anyway, the task records why (time, CPU or memory limit) and what it was reading.

## When an opportunity becomes a lead

- **Autopilot on**: a lead is made when someone **replies with interest** or books a call. Until then the match waits in **Opportunities**, and the Sales Rep emails it if it has a checked address and its match % is high enough.
- **Autopilot off**: matches at or above **Add to Leads automatically from match %** (Bot knowledge → Email & calls, default 70) that have an email or phone become leads straight away.
- Most news and tender items come without a contact. The Opportunity Finder looks for the buyer's official contact a few at a time; those still without one wait in Opportunities as "waiting for a contact".

## Checking that everything works

**In the app:** **Automation → Agents**. Each card shows Active, Waiting (and for what), Paused, or Error (with the reason). The **Health Monitor** panel shows a score, problems with an Open link, what it fixed by itself, the chatbot's funnel (chats → contacts → calls), and every agent's state.

**In Supabase → SQL Editor:**

```sql
-- the schedule: last_answer 200 = working, 401 = the CRON_SECRET differs, 404 = a function isn't deployed
select * from plinkmind_schedule_status();

-- the last tasks, newest first
select agent, kind, status, attempts,
       to_char(started_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI') as started,
       to_char(finished_at at time zone 'Asia/Kolkata', 'HH24:MI:SS') as finished,
       left(coalesce(error, result::text), 140) as outcome
from agent_tasks order by created_at desc limit 20;
```

## Troubleshooting

| You see | Means | Do |
|---|---|---|
| Every card idle, nothing new for hours | The schedule isn't reaching the orchestrator | `select * from plinkmind_schedule_status();` and fix what `last_answer` says (above) |
| "Stopped by Supabase's time limit … while: <source>" | That run had more to do than fits | Nothing: the rest runs next time. On a paid plan set `FUNCTION_WALL_SECONDS=400`. If it's always the same source, pause that source |
| "… CPU limit" or "… memory limit … while: <source>" | That source's page or document is too heavy | Pause that source (Automation → Sources) |
| A card says **Waiting** | The agent needs something from you | The card says what (e.g. "Add what you sell", "Turn on Autopilot") |
| Sales Rep sends nothing | Autopilot off, test mode on, outside working hours (Mon–Sat 9:30–18:30), daily limit reached, or no matches with a checked email | Bot knowledge → Autopilot; the Health Monitor names the reason |
| An agent shows **Error** and the next runs succeed | An old failure | It clears by itself after the next successful run |

The end-to-end test (`npm run test:e2e`) runs all nine agents against a real database and the real functions; see the top of `tests/e2e/run.mjs`.
