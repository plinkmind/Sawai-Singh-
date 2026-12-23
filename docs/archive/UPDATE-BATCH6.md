# Update 6 — discovery that finds buyers, and a six-item app

What changed, what to deploy, and how to check it works.

## 1. What changed

### Discovery (why it was not finding opportunities)

| Problem | Before | Now |
|---|---|---|
| Needed a city | No city on the website and none typed → no searches at all | Buying-intent searches are built from your offerings alone. A city only adds optional organisation lists. Target market: local / one country / worldwide (`bot_settings.target_market`, `target_country`) |
| Found organisations, not buyers | Mostly lists of schools, hospitals… | Every offering gets tender / RFP / request-for-quotation / "looking for" searches (`finder/intent.ts`, `finder/auto.ts`). Tenders and RFPs are handled first |
| Contact filter threw matches away | A match without an email or phone was never saved; Freelancer was skipped entirely | Every relevant match is saved. A separate step (`finder/enrich.ts`) then looks for the buyer's contact: the source page, its tender document, the buyer's own website, and the AI model if connected. `opportunities.contact_status` = found / pending / not_found. The contact rule now applies to organisation lists only |
| Manual sources | You managed feeds, portals and keys | Sources are created and rebuilt automatically from offerings + market. The Sources page is under Settings for special cases only |
| Keyword-only matching | Only the built-in categories matched; other wording was missed | Offerings match by their own name and keywords whatever the category. With an AI model connected, items that read like a request to buy but score low on keywords are read by the model, which also picks the offering and names the buyer. Without a model the keyword rules still work |
| Slow | Every 3 hours, one organisation search per run | Opportunity Finder and Web Scout run hourly. Sources waiting longest go first; automatic searches that keep finding nothing are checked less often (up to every 6 hours); up to 3 organisation searches per run |

Also fixed: `finder/index.ts` started with a stray line of SQL, which stops the function from loading at all when deployed.

### The schedule files

`006`, `011` and `024` had a real project address and a real secret written into them. They are placeholders again. **Because that secret was inside the project folder (and any copy or ZIP of it), treat it as known to others: make a new one** (step 2.4).

`024_orchestrator_schedule.sql` now refuses to run while a placeholder is left, or when an API key is pasted where the cron secret belongs.

### The app

Six menu items: Dashboard, Opportunities, Leads, AI Conversations, Meetings, Settings.

| Old page | Now |
|---|---|
| Get started | Settings → Business profile (website, what you sell, Start automation) |
| Find clients | Settings → Organisation searches (optional) |
| Sources | Settings → Discovery sources (managed automatically) |
| Outreach | AI Conversations → Outreach tab |
| Inbox | AI Conversations → Inbox tab |
| Calls | Meetings |
| Offerings, Bot knowledge | Settings → Your business |
| Insights, Email performance | Summary on the Dashboard; full pages under Settings → Reports |
| AI Agents | Status panel on the Dashboard; full page under Settings → AI agents |
| Team, Website widget | Settings → Optional |
| Events | Removed from the app (the table and the chatbot's use of it are untouched) |
| Save post, Proposal | Unchanged tools, opened from their own links |

Old addresses (`/calls`, `/inbox?c=…`, `/knowledge#autopilot`, …) redirect, so links in alert emails keep working. No table and no backend function was deleted.

## 2. Deploy (in this order)

1. **Database**: Supabase → SQL Editor → run `supabase/migrations/025_discovery.sql`. Safe to run again.
2. **Functions**: redeploy the two that changed.
   ```
   supabase functions deploy finder --no-verify-jwt
   supabase functions deploy orchestrator --no-verify-jwt
   ```
   The finder has two new files: `intent.ts` and `enrich.ts`. If you paste files in the Supabase browser editor, add both.
3. **App**: `npm ci && npm run build`, then publish `dist/` the way you do now (Vercel / Netlify build it themselves on push).
4. **New cron secret** (do this once):
   - Make a long random text (40+ characters).
   - Supabase → Edge Functions → Secrets → set `CRON_SECRET` to it. It must be the same for all five functions.
   - Open `024_orchestrator_schedule.sql` **in the SQL editor**, replace `YOUR-PROJECT-REF` and `YOUR-CRON-SECRET`, run it. Do not save the file with the secret in it.
   - If you use the daily / Monday emails, do the same with `014_advanced_schedule.sql`.
   - In Settings → Bot knowledge → Autopilot press **Connect replies / Reconnect** (the reply webhook key is derived from the cron secret).
5. In the app: Settings → Business profile → check the offerings and market → **Start automation**.

## 3. Check that it works

Run these in the SQL editor a few minutes after step 4:

```sql
-- the schedule exists and is active
select jobname, schedule, active from cron.job where jobname = 'plinkmind-orchestrator';
-- the orchestrator answers 200 (401 = the secret in the schedule and CRON_SECRET differ)
select created, status_code, left(content, 200) from net._http_response order by created desc limit 5;
-- the agents really ran
select agent, kind, status, finished_at, left(error, 120) from agent_tasks order by created_at desc limit 10;
-- what discovery saved, and how many still wait for a contact
select contact_status, count(*) from opportunities where status = 'new' group by 1;
```

In the app, Settings → Business profile shows the last search and warns when the agents are on but nothing has run for hours.

## 4. Good to know

- **AI model**: semantic matching, buyer names and the fuller website reading need a model connected in Settings → Bot knowledge → Autopilot. Without one the rule-based matching runs.
- **Open-web search** is optional: save a Serper key in Settings → Organisation searches → Keys and web searches are added automatically (each costs one Serper credit, each is repeated at most twice a day). News and Freelancer searches need no key.
- **Contacts are never guessed.** A news site's own address is never taken as the buyer's, an address from the AI is only used if it is written on the page, and every email's domain is checked for a mail server. Opportunities with no public contact stay in the list, marked "No public contact found", with the link to reply on the source page.
- Emails to prospects go out only while Autopilot is on, as before.

## 5. Tests

`npm run check` — shared files in sync, 92 tests (new: `tests/discovery.test.mjs`, plus additions to the setup, website and database tests), and the build.

## 6. Automation: its own menu item, with source cards (app + finder)

**Deploy:** push the app, and redeploy the finder (`supabase functions deploy finder --no-verify-jwt`). No SQL.

**Menu:** Dashboard, Opportunities, Leads, AI Conversations, Meetings, **Automation**, Settings. Automation has one header (status, Start / Pause, Search now) and three tabs:

1. **Sources** — one switch for automatic searches, then every direct source as a card with a label (Free / Needs your key / Needs your seller account) and a switch. Search box and filters on top.
2. **Organisation lists** — "Who" + "Where" + offering, then Add.
3. **Agents and activity** — each agent's status, timing and log.

Old addresses (`/settings/sources`, `/settings/agents`, `/find-clients`, …) redirect.

**Two ways to add a source yourself**
- **Add your own source** — paste a page or RSS address; the app shows what it reads before saving.
- **Add a platform with API key** — pick a known platform or paste any JSON API address, paste the key, Test, Save. The key is stored on the server only.

**New sources**

| Source | Needs | Notes |
|---|---|---|
| TED — European Union | nothing | |
| UK — Find a Tender | nothing | last 7 days of tender notices |
| World Bank | nothing | |
| SAM.gov — United States | free key from sam.gov | checked once a day: the free key allows few calls |
| TradeIndia | User ID, Profile ID and key from My Inquiry API | every inquiry is kept (no match filter) |
| Google News | nothing | added to the automatic searches, one per offering |

**None of the new ones has been tried against the live service** (they could not be reached from where this was built). Turn each on and press the flask icon: it shows what was read. If one shows nothing or an error, send the message and its settings in `src/finder/catalog.js` get corrected. GeM has no official public API, so it was not added.

### Adding a source to the catalogue

Edit **`src/finder/catalog.js` only**: copy one entry and change it. The top of that file explains every field, including date tokens for APIs that need a date range and `key.extra` for platforms that want an account id as well as a key. `npm test` checks each entry.

## 7. Two more agents: Sales Manager and Assistant

**Deploy:** run `supabase/migrations/026_manager_assistant.sql` in Supabase, then
```
supabase functions deploy notify --no-verify-jwt
supabase functions deploy orchestrator --no-verify-jwt
```
`notify` has a new file, `briefing.ts`. Then push the app.

**Sales Manager** (every 4 hours) reviews the pipeline and the other agents and keeps one list, shown in Automation → Agents and activity:
- urgent: good leads with no activity for 2+ days, matching tenders closing within 5 days that nobody answered, prospects waiting for a meeting time, conversations waiting 4+ hours, an agent with an error
- worth a look: active leads with no owner (teams only), meetings tomorrow with no link, good opportunities with no public contact, an agent waiting for you, many sources failing

It also **learns from results** (suggestion 1): an automatic search with 12+ rejected results in 30 days and none accepted is paused, with a note saying why; your own sources are only reported. When enough matches near the line were judged, it suggests raising or lowering the minimum match %. It never changes that setting itself. Only new urgent items create an alert, so it doesn't repeat itself.

**Assistant** sends one summary a day at the time you choose (India time), on WhatsApp and by email: opportunities found (with the best ones), contacts found, new and hot leads, emails sent, meetings booked, deals won, conversations waiting, today's remaining and tomorrow's meetings, and the Manager's top items. "Send now" sends it straight away.

**WhatsApp delivery.** It uses the WhatsApp Business number already connected in Settings → Bot knowledge → Channels. WhatsApp only delivers a business's free-text message within 24 hours of your last message to that number. For delivery every day, create a **Utility** template once in WhatsApp Manager with the body `Your PlinkMind daily summary: {{1}}`, and write its name in the Assistant's settings; the summary is then sent on one line. Without either, the summary still goes by email and is shown in the app, with the reason WhatsApp refused.

Not tried against the live WhatsApp API from here: press **Send now** once after deploying and check it arrives.

## 8. Admin-only Automation, Clear data, a smarter chatbot, and the Health Monitor

**What changed**
- **Automation is admin-only.** Team members don't see it in the menu, on the Dashboard or in Settings; opening `/automation` directly shows "Admins only". (The database already refused their changes; now the screen matches.)
- **Settings → Data → Clear data** (admins). Shows how much there is, then deletes leads, opportunities, chats, calls, emails sent, alerts and agent history for *your organisation only*, after you type `DELETE`. Tick "also clear my setup" to remove offerings, sources, searches, FAQs, events and the website too. Always kept: team, settings, keys, and the **do-not-contact list** (so nobody who unsubscribed gets emailed again). Agents are stopped afterwards. This cannot be undone.
- **Chatbot no longer stops after "book a call":**
  - After booking it asks what the call should cover (saved on the lead), then keeps answering.
  - A visitor who already has a call is offered to **move** it instead of booking a second one.
  - With an AI model connected, the AI leads the talk (answers, asks what they need, steers to a call); name, phone and time still follow the fixed steps. Switch: Settings → Bot knowledge → "Let the AI model lead chatbot conversations" (on by default).
  - "Talk to our team" no longer silences the bot forever: if nobody from the team replies within 10 minutes, the bot comes back. You get an alert linking to the chat.
  - An error no longer hands the chat to nobody: the visitor is asked to send again; only after 3 errors in a row does it go to the team. Errors appear in the agent activity log.
- **Health Monitor (9th agent)**, every 6 hours or "Check now" in Automation → Agents. It checks the schedule, stuck tasks, failing sources, unanswered chats, calls without a time, email and alert setup, AI setup and duplicates, gives a score, and **fixes the safe things by itself**: restarts stuck tasks, un-sticks a website analysis, hands unanswered chats back to the bot, pauses automatic searches that keep failing, repairs unreadable call hours and invalid alert emails. Everything else it reports with an Open link. It never deletes anything and never changes code.

**Deploy**
1. Supabase → SQL editor: run `supabase/migrations/027_health_cleardata.sql`.
2. Deploy the functions:
   ```
   node scripts/sync-shared.mjs
   supabase functions deploy chat notify orchestrator
   ```
3. Push the app (Vercel redeploys): `git add -A && git commit -m "Admin-only automation, clear data, chatbot, health monitor" && git push`
4. Automation → Agents → Health Monitor → **Check now**.

## 9. Opportunity filters fixed; Health Monitor watches the chatbot and every agent

**What changed**
- **Opportunities filters work on everything.** Any match / 30% / 50% / 70% / 85%, the offering filter, "Only with email or phone" and search used to look only at the first 200 opportunities already on screen. They now filter in the database, so they cover all of them, with **Show more** at the bottom.
- **A search box on the Opportunities page** (title, organisation, source, summary, email), with an ✕ to clear it, plus a line showing how many match and how many are in the other tabs, and **Clear filters**. Download CSV uses the same filters and search.
- **Health Monitor: chatbot conversion.** For the last 7 days it shows chats → kept talking → left phone or email → booked a call, and reports:
  - nobody left a contact, or contacts but no calls
  - where people leave while booking (name, phone/email, organisation or call times), with what to change
  - how much the bot couldn't answer, with example questions to add as FAQs
  - the AI model failing (wrong key, no credit), so the bot fell back to its menu
  - most visitors writing once and leaving
  These are advice only; it changes nothing in your chats.
- **Health Monitor: every agent.** A table of all 9 agents: Working, Behind, Failing, Waiting for you, Paused. It reports an agent that fails more than it works, one that's behind schedule, one waiting for you, the Opportunity Finder searching without finding anything new, and the Sales Rep not writing to strong matches that have an email.

**Deploy** (no new SQL)
1. `node scripts/sync-shared.mjs` then `supabase functions deploy chat notify`
2. Push the app: `git add -A && git commit -m "Opportunity filters, chatbot and agent health" && git push`
3. Automation → Agents → Health Monitor → **Check now**. The chatbot numbers fill in as new chats come in (questions it couldn't answer are recorded from now on).

## 10. Business directories and other countries in Organisation searches

**What changed**
- Organisation searches can now search these directories: Yelp (US, Canada, UK, Australia), Yellow Pages (US), BBB, YellowPages.ca, Canada411, 411.ca, Gelbe Seiten, Das Örtliche, wlw.de, Yell, Thomson Local, FreeIndex, Scoot, True Local, Yellow Pages Australia, dLook, Yellow Pages UAE, Emirates Business Directory.
- **How it works:** Google (through your Serper key) is asked which businesses are listed on that directory for "who + city". Only the business **name** is kept. Then the business's own website is found and its email and phone are read from there, and the email is checked. Nothing is copied from the directory itself.
- **DMCC is not included.** Its directory page forbids using it for email or phone marketing. To reach DMCC companies, use a map search instead (Who: "trading companies", Where: "JLT Dubai", Country: United Arab Emirates).
- Map searches through Serper or Google now have a **Country** choice (More options), so they work outside India too. Phone numbers are now found in any country's format.
- **Cost:** about 1–2 Serper searches per business (20 businesses ≈ 25–45 searches). The free Serper plan has 2,500. A directory search is capped at 30 businesses per run; the rest come on the next run.

**Deploy**
1. Supabase → SQL editor: run `supabase/migrations/028_directories.sql`.
2. `node scripts/sync-shared.mjs` then `supabase functions deploy finder`
3. Push the app: `git add -A && git commit -m "Business directories in organisation searches" && git push`

**Use it**
1. Automation → Organisation searches → Keys (bottom): save your **Serper API key** (serper.dev, free, no card).
2. In **Add a list**: Who = e.g. `dentists`, Where = e.g. `Toronto`, choose the offering.
3. **Search a business directory** → pick one (grouped by country) → **Add and search**.
4. Results appear on the page and in Opportunities. The search repeats every week (More options to change).

## 11. Everything from your offerings, automatically

**What changed**
- Organisation searches are now **built by themselves from your offerings**, the same way the Discovery sources already were. For each active offering, PlinkMind takes **who buys it** (the "Who buys it" column in Business profile, or ideas from its category) and your **market** (country and cities), then sets up:
  - **India:** the free map (OpenStreetMap) for schools, hospitals, hotels…, and Google Maps through Serper for other kinds of customers.
  - **US, Canada, Germany, UK, Australia, UAE:** the business directories, spread over all of that country's directories (B2B customers in Germany go to wlw.de first).
  - **Other countries:** Google Maps through Serper.
  - **Apollo:** if your Apollo key is saved and your profile names decision makers, one job-title search per offering.
- **Cities:** the cities in your market, or the 3 main cities of the country when you sell country-wide.
- **Kept up to date every hour:** add an offering, change who buys it, change the market or save a key, and the lists follow. Lists that are no longer needed are removed. Ones that already ran keep their schedule, so no credits are wasted. The lists you add yourself are never touched, and an automatic list you switch off stays off.
- **Credits:** at most 9 paid lists (directories and maps), each finding up to 15 businesses every 2 weeks, about 500 Serper requests a month. The free map has no limit.
- Organisation searches → **Automatic lists from your offerings**: on/off switch, what's running, and **Build now**.

**Deploy**
1. Run `supabase/migrations/028_directories.sql` again (it now also adds the on/off setting; safe to run twice).
2. `node scripts/sync-shared.mjs` then `supabase functions deploy finder`
3. Push the app.

**What you do once**
1. Business profile: for each offering fill in **Who buys it** (e.g. `schools, museums, event companies`).
2. Set the **market**: country, and cities if you only sell in some.
3. Save the **Serper key** (and Apollo if you use it) in Organisation searches → Keys.
4. Press **Start automation** (or Save). From then on it runs by itself; results arrive in Opportunities, and Autopilot emails the checked ones when it's on.

## 12. Fix: "The worker stopped before finishing (time limit or restart)"

**Why it happened**
Supabase stops an Edge Function worker 150 seconds after it starts on the Free plan (400 s on paid plans), and allows 2 s of CPU per request. Background work gets no extra time. Several runs could take longer than that:
- **Opportunity Finder:** sources were read 6 at a time, and inside a batch every new item could be sent to the AI model one after another (up to 30 s each), web pages followed 8 at a time and a tender PDF read. The time check was only between batches, so one batch could run past the limit.
- **Web Scout:** up to 3 organisation searches per run; map (Serper/Google) and Apollo searches had no time check at all (up to 60 businesses, a website read for each), and a directory search could take 100 s by itself.
- **Website analysis** (Master Orchestrator) and **Autopilot** (5 emails with AI-written openings, follow-ups, lead scoring) had the same pattern.
- Supabase counts the 150 s from when the worker started, and a worker serves several requests, so a run could also land in a worker that had already used part of its time.

**What changed**
- One clock per run (`_shared/deadline.ts`), counted from the worker's start, ending 25 s before Supabase's limit to leave time to save and report. Every slow step checks it before starting more work: source batches, page and PDF reading, AI checks, contact lookups, each organisation search (map, directory, Apollo, OpenStreetMap), Autopilot emails, follow-ups and lead scoring, and the website reading and its AI call.
- Work that doesn't fit is **not lost**: sources not read wait for the next hourly run; an organisation search that stops early is saved with what it found and runs again within the hour (the businesses already done are skipped); emails not sent go out on the next run.
- Sources read per run: 36 → 24 (the rest next hour). AI check per item: 30 s → 20 s at most.
- If Supabase still stops a worker, the task is reported **at once** with the real reason (time, CPU or memory limit) and retried, instead of hanging for 10 minutes as "worker stopped".
- Tidied: two unused old pages removed (Events, GetStarted); two type warnings in Autopilot fixed.

**Deploy**
1. `node scripts/sync-shared.mjs`
2. `supabase functions deploy finder autopilot orchestrator notify chat`
3. Push the app: `git add -A && git commit -m "Fix agent time limits" && git push`
4. **Paid Supabase plan only:** add the secret `FUNCTION_WALL_SECONDS` = `400` (Edge Functions → Secrets) so runs use the longer limit. On the Free plan don't add it.

No SQL this time. The red "Error" on Web Scout and Opportunity Finder clears by itself after their next successful run (within the hour), or press **Run now** on each card.

## 13. Fix: Web Scout and Opportunity Finder still stopped ("worker stopped")

**What the task list showed** (Supabase Free plan)
- Nearly every Web Scout and Opportunity Finder run died, including all 3 retries of each, while the runs that finished were short (39–109 s). So time alone wasn't the cause.
- The two always started and died **together**. Both run in the same function (`finder`). Supabase can put two requests to one function into the same worker, which then shares 256 MB of memory, 2 s of CPU per request and one time limit. Two heavy runs side by side were too much, and Supabase stopped the worker with both inside.
- The heaviest step is reading tender **PDFs** (up to 6 MB each, every page, up to 8 per run, plus more during the contact lookup), and pages were downloaded whole (up to 4 MB) before being read.

**What changed**
- **One at a time:** Web Scout and Opportunity Finder never run together any more. The second waits until the first is done, without using up an attempt. The same applies to the AI Sales Representative and Lead Qualification, which share the `autopilot` function.
- **Lighter PDFs:** at most 2.5 MB, only the first 5 pages (dates, budget and contact are near the start), memory freed after each, at most 3 per run shared with the contact lookup (was 8 + unlimited).
- **Capped downloads:** pages stop downloading at 1.5 MB (the start of a page is what's needed); feeds and API answers above 3 MB are refused instead of loaded.
- **4 sources at a time** instead of 6.
- **Faster, clearer recovery:** a run that went silent is taken back after 7 minutes instead of 10–12, and the message says what it was reading when it stopped ("… while: <source name>"). If a particular source is the problem, it shows.
- All of section 12 (the time clock) still applies.

**Deploy**
1. Supabase → SQL Editor: run `supabase/migrations/029_one_at_a_time.sql`.
2. In the terminal, in the project folder:
   ```
   node scripts/sync-shared.mjs
   npx supabase functions deploy finder orchestrator autopilot notify chat
   git add -A
    && git commit -m "Agents one at a time, lighter PDFs" && git push
   ```
3. Clear the runs that are stuck right now (SQL Editor):
   ```sql
   select recover_agent_tasks(7);
   ```
4. Automation → Agents → **Run now** on Opportunity Finder, then on Web Scout. They now run one after the other, so the second starts within a minute or two of the first finishing.
5. After an hour, run the task-list query again. Each run should show `done`.
