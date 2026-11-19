# Installing PlinkMind Sales

About an hour. You need a GitHub account, a [Supabase](https://supabase.com) account, a [Vercel](https://vercel.com) account and a [Brevo](https://brevo.com) account (all have free plans).

Supabase's and Vercel's screens change their wording from time to time. If a button name doesn't match, look for the closest one.

**Two ways to sell it**

- **One installation for many clients (hosted).** You install it once. Each client signs up on your address and gets their own private organisation, agents and settings. Keep sign-ups **on** (step 3). Each client saves their own Brevo key in the app, so their emails go from their own address and domain.
- **One installation per client (dedicated).** You repeat this guide for each client, in their own Supabase and Vercel accounts. Turn sign-ups **off** and invite their team from the app.

**Supabase plan.** The Free plan works for trying it out, but for paying clients use **Pro**: free projects are paused after a week without visits, and Pro gives the agents 400 seconds per run instead of 150 (see [AGENTS.md](AGENTS.md)).

---

## 1. Supabase project (5 min)

1. supabase.com → **New project**. Choose a strong database password and the region closest to your clients (Mumbai for India).
2. When it's ready, open **Project Settings → API** and keep these handy:
   - **Project URL**, like `https://abcdefghijklmnopqrst.supabase.co`. The part before `.supabase.co` is the **project ref**.
   - **anon / publishable key** (for the app).

## 2. Database (2 min)

**SQL Editor → New query** → paste the whole of `supabase/install.sql` → **Run**. It should end with "Success. No rows returned".

> `install.sql` is for a new, empty project only. An installation that already runs is updated with [UPGRADE.md](UPGRADE.md) instead.

## 3. Logins (3 min)

**Authentication → URL Configuration**:
- **Site URL**: your app's address (from step 7; you can come back and fill it in).
- **Redirect URLs**: add the same address followed by `/**`.

**Authentication → Sign In / Providers → Email**:
- Hosted for many clients: keep **Allow new users to sign up** on. Every sign-up gets its own organisation.
- Dedicated to one client: turn it off. Create the first user under **Authentication → Users → Add user**; they invite everyone else from the app (**Settings → Team**).

The first person to sign up becomes the admin of the first organisation.

## 4. Secrets (5 min)

**Edge Functions → Secrets → Add new secret**:

| Name | Value | Needed |
|---|---|---|
| `CRON_SECRET` | A random text of 32+ characters. Make one with `openssl rand -base64 32`, or a password manager. Not an API key. | Yes |
| `SITE_URL` | Your app's address, e.g. `https://sales.yourcompany.com` (links in emails and alerts) | Yes |
| `BREVO_API_KEY` | A Brevo API key used when a company hasn't saved its own (brevo.com → SMTP & API → API keys) | Recommended |
| `ALLOWED_ORIGINS` | Your app's address(es), comma separated, e.g. `https://sales.yourcompany.com,http://localhost:5173`. Other websites then can't call the functions. | Recommended |
| `FUNCTION_WALL_SECONDS` | `400`, **only on a paid Supabase plan** (lets each agent run do more). Leave it out on the Free plan. | Paid plan |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided by Supabase automatically.

## 5. Functions and the schedule (15 min)

Install the [Supabase CLI](https://supabase.com/docs/guides/cli) (or use `npx supabase`), then in the project folder:

```bash
npx supabase login
npx supabase link --project-ref YOUR-PROJECT-REF
npm run sync:shared
npx supabase functions deploy chat finder notify autopilot orchestrator --no-verify-jwt
```

`--no-verify-jwt` is required: website visitors and the scheduler aren't logged in, and each function checks access itself. If you deploy from the dashboard instead, turn **Verify JWT** off in each function's settings.

Then start the schedule. **SQL Editor**, with your own two values (the second is exactly the `CRON_SECRET` from step 4):

```sql
select plinkmind_schedule('https://YOUR-PROJECT-REF.supabase.co', 'YOUR-CRON-SECRET');
```

It stores both values encrypted in Supabase Vault and starts three jobs: the orchestrator every 2 minutes, the daily check at 09:15 and the Monday report (India time). Nothing secret is written in any file.

A few minutes later, check it:

```sql
select * from plinkmind_schedule_status();
```

`last_answer` should be **200**. **401** means the secret given to `plinkmind_schedule` and the `CRON_SECRET` function secret differ: run `plinkmind_schedule` again with the right one. **404** means a function isn't deployed.

## 6. Email (Brevo) (10 min)

Each company can send through its own Brevo account. In the app: **Settings → Bot knowledge → Email & calls → Your Brevo API key**. Without one, the server's `BREVO_API_KEY` is used.

In Brevo, for every sender address:
1. **Senders, domains → Senders → Add a sender** (e.g. `sales@yourcompany.com`) and verify it.
2. **Domains → Add a domain** and add the DNS records Brevo shows (SPF, DKIM, DMARC). Without this, emails often land in spam.

## 7. The app on Vercel (10 min)

1. Push this project to a GitHub repository (private).
2. vercel.com → **Add New → Project** → import the repository.
3. **Environment Variables**: `VITE_SUPABASE_URL` = the Project URL, `VITE_SUPABASE_ANON_KEY` = the anon / publishable key.
4. **Deploy**. Optionally add your own domain under **Settings → Domains**.
5. Put this address in Supabase (step 3: Site URL and Redirect URLs) and in the `SITE_URL` secret (step 4).

## 8. First sign-in (15 min)

Sign up (or sign in) on the app, then as the admin:

1. **Settings → Business profile**: your website, your offerings and, for each one, **Who buys it** (e.g. `hospitals, clinics`), and your **market** (country, and cities if you only sell in some). Everything the agents search comes from this.
2. **Settings → Bot knowledge**: company details, chatbot wording, **Email & calls** (sender, alert emails, call hours), and FAQs.
3. **Automation → Organisation lists → Keys**: a free **Serper** key (serper.dev) is enough to start; it unlocks web search, maps and the business directories.
4. **Settings → Website widget**: paste the one-line script on your website.
5. **Automation → Start automation**. The agents run from now on. Open **Automation → Agents** after a few minutes: each card should show Active or Waiting (with what it waits for), not Error.

Then, when you're ready:
- **AI model** (makes the chatbot and the emails much better): [AUTOPILOT.md](AUTOPILOT.md), step 3.
- **Automatic emails**: [AUTOPILOT.md](AUTOPILOT.md). Start in test mode.
- **WhatsApp, Messenger, Instagram, Google Calendar**: [CHANNELS.md](CHANNELS.md).

## 9. Check it

- **Automation → Agents → Health Monitor → Check now.** Fix what it lists as problems; it explains each one.
- After an hour, each agent's card shows tasks done. If Opportunity Finder or Web Scout show **Error**, see [AGENTS.md](AGENTS.md) → Troubleshooting.
