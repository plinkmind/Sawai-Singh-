# Updating an installation that already runs

The database is changed by the files in `supabase/migrations/`, in number order. An installation that already runs only needs the files it hasn't run yet; every file from 022 on is safe to run again.

After any update: deploy the functions and push the app.

```bash
npm run sync:shared
npx supabase functions deploy chat finder notify autopilot orchestrator --no-verify-jwt
git add -A && git commit -m "Update" && git push        # Vercel redeploys the app
```

---

## To version 2.6: clients work with your AI and start by themselves

1. **Database.** SQL Editor → run `037_shared_ai.sql` (after 036).
2. **Functions and app:**
   ```bash
   npm install
   npm run sync:shared
   npx supabase functions deploy chat finder notify autopilot orchestrator --no-verify-jwt
   git add -A && git commit -m "2.6: shared AI, automatic start" && git push
   ```
3. **Your own company:** Bot knowledge → Autopilot has your AI address, model and key, and **Test AI** works. This is the AI every company uses.
4. **Replies (recommended):** connect a reply domain there too (docs/AUTOPILOT.md, step 4). New companies then share it.
5. **Try it:** Settings → Companies → New company, sign in as that company in a private window, and do the three steps.

## To version 2.5: only important opportunities, feedback from clients

1. **Database.** SQL Editor → run `035_small_runs.sql` (if not run yet), then `036_feedback_quality.sql`.
   036 moves old opportunities with no buying signal to **Not relevant** (nothing is deleted) and corrects
   customer companies that were given PlinkMind's description and chatbot greeting.
2. **Functions and app:**
   ```bash
   npm run sync:shared
   npx supabase functions deploy chat finder notify autopilot orchestrator --no-verify-jwt
   git add -A && git commit -m "2.5: important opportunities, feedback" && git push
   ```
3. **Check:** Bot knowledge → Email & alerts has your **alert email** (feedback from clients is emailed there),
   and Bot knowledge has an **AI** connected (the best filter for opportunities).
4. **Each offering's keywords** (Settings → Offerings) should name the thing you sell ("VR lab", "drone survey"),
   not who buys it ("schools"): matches now need one of these.

## To version 2.4: more ways to reach clients

1. **Database.** SQL Editor → run `034_reach_more.sql`.
2. **Functions and app** (chat and autopilot changed):
   ```bash
   npm run sync:shared
   npx --yes supabase functions deploy chat autopilot --no-verify-jwt
   git add -A && git commit -m "Reach more clients" && git push
   ```
3. **Settings → Bot knowledge → Autopilot** shows the new options:
   - **Alert me when a client opens the email** (on by default). Works for emails sent through Gmail.
     Opening the bot's email yourself in Gmail → Sent can count as an open, so look at it there only when needed.
   - **Write once more after (days)**: one fresh email to clients who never replied. 45 is a good start, 0 = off.
   - **WhatsApp outreach** (off until you switch it on): needs WhatsApp connected in Channels and an approved template.
4. **Phone-only leads** now get a short **call script** on the lead's Timeline (needs the AI set up).
5. **Deleted opportunities with a contact** can come back: `supabase/revive-deleted.sql` (Step 1 shows how many, Step 2 brings them back).

### The WhatsApp template (once)
Meta → WhatsApp Manager → Message templates → Create → category **Marketing**, language **English**, name e.g. `plinkmind_intro`. Body:

> Hello {{1}}, this is PlinkMind. We work on {{2}} and saw that this may be relevant for you. Would you like a short call or some details here? Reply STOP if you'd rather not hear from us.

Meta approves it in minutes to a day. Then type the name in **WhatsApp outreach → template name**, tick the box, Save.
Each number gets one message only; their reply goes to Inbox, the WhatsApp bot answers, and the opportunity becomes a lead.

---

## To version 2.2: selling to companies (Settings → Companies)

1. **Database.** SQL Editor → run `032_companies.sql`.
2. **Functions and app:**
   ```bash
   npm run sync:shared
   npx --yes supabase functions deploy chat finder notify autopilot orchestrator --no-verify-jwt
   git add -A && git commit -m "Companies" && git push
   ```
3. **Supabase → Authentication → Sign In / Providers → Email**: switch off **Allow new users to sign up**
   (the database already gives self-made accounts no company; this also stops empty logins being made).
   Then check that inviting a colleague on Settings → Team still works.
4. Sign in as yourself → **Settings → Companies → New company**.

What changes for customers: the login page has no "Create account"; each company uses its own
Gmail/Brevo/AI keys (your server `BREVO_API_KEY` now only sends for your own company); everyone
can **Change my password** from the menu at the top right.

---

## To version 2.1: the bot talks to clients through Gmail (December 2026)

1. **Files.** Copy the new files over your project. Make sure these four old files are **gone** from
   `supabase/migrations/` (they were removed in 2.0 and break a new install): `006_schedule.sql`,
   `011_autopilot_schedule.sql`, `014_advanced_schedule.sql`, `024_orchestrator_schedule.sql`.
2. **Database.** SQL Editor → run `031_gmail_bot.sql`. It adds the Gmail settings, the bot's questions
   to you, the lead timeline, safer defaults (3 follow-ups, 20 emails a day) and the job that reads
   Gmail replies every 3 minutes. Check: `select jobname, schedule from cron.job;` shows `plinkmind-replies`.
   (If it doesn't, run your `select plinkmind_schedule('https://…supabase.co', '<CRON_SECRET>');` again.)
3. **Functions and app** (shared code changed, so deploy all five):
   ```bash
   npm run sync:shared
   npx supabase functions deploy chat finder notify autopilot orchestrator --no-verify-jwt
   git add -A && git commit -m "Bot talks to clients through Gmail" && git push
   ```
4. **Connect Gmail**: follow [GMAIL.md](GMAIL.md).

---

## To version 2.0 (from the November 2026 builds)

If your installation was set up with the old schedule files (006, 011, 014, 024), do all of this once.

**0. Replace the project files.** Version 2.0 deletes files, and copying the new ones over the old folder would leave the deleted ones behind (including the old schedule files with the secret in them). In your project folder, delete everything **except the `.git` folder and your `.env` file**, extract the new version into it, then:

```bash
npm install
npm run check
git add -A
git status          # the deleted files show as "deleted" — that's expected
git commit -m "Version 2.0"
```

**1. New schedule secret.** The old schedule files had the secret written inside them, and they were committed to Git, so treat the old secret as public.
- Make a new one: `openssl rand -base64 32` (or a password manager, 32+ characters).
- Supabase → **Edge Functions → Secrets** → `CRON_SECRET` → replace it with the new one.

**2. Database.** SQL Editor, run each of these files that you haven't run yet, in order:
- `027_health_cleardata.sql` (Health Monitor, Clear data)
- `028_directories.sql` (business directories, countries, automatic lists)
- `029_one_at_a_time.sql` (Web Scout and Opportunity Finder never run together)
- `030_schedule_setup.sql` (the schedule without secrets in files)

**3. The new schedule**, with the new secret from step 1:

```sql
select plinkmind_schedule('https://YOUR-PROJECT-REF.supabase.co', 'THE-NEW-CRON-SECRET');
```

This removes the old jobs (which carried the old secret) and starts the new ones. Check after a few minutes:

```sql
select * from plinkmind_schedule_status();   -- last_answer 200 = working
```

**4. Clear runs left over from before**, then deploy the functions and push the app (top of this page):

```sql
select recover_agent_tasks(7);
```

**5. Optional, paid Supabase plan:** add the secret `FUNCTION_WALL_SECONDS` = `400`.

**6. In Git:** the old files `006_schedule.sql`, `011_autopilot_schedule.sql`, `014_advanced_schedule.sql` and `024_orchestrator_schedule.sql` are deleted in this version. The old secret is still in your Git history; that's why step 1 replaces it.

What changed in this version: [CHANGELOG.md](../CHANGELOG.md).
