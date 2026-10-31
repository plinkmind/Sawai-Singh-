# Opportunity Finder, Calls & Alerts — setup (about 30 minutes, free)

What you get:

1. **Opportunities**: every 3 hours the app checks your sources (Google Alerts, RSS feeds, Freelancer.com) for public needs that match your offerings, gives each a match %, and lists them.
2. **One-click email**: the app writes the email; you check it and click **Send** (through Brevo, from your company address). The opportunity becomes a lead.
3. **Chatbot books calls**: the email's link opens your chatbot, which asks name and phone and offers real call times (Mon–Sat, India time). The call appears in **Calls**.
4. **Alerts**: your team gets an email and an in-app popup (with sound) when a call is booked, and again 30 minutes before the call.

---

## Step 1 — Database (2 min)

Supabase → **SQL Editor** → paste and run `supabase/migrations/005_finder_calls.sql`.
(Run 001–004 first if you haven't.)

## Step 2 — Brevo email account (10 min)

1. Sign up free at **brevo.com**.
2. **Senders, domains & dedicated IPs → Senders → Add a sender**: use a company address such as `sales@plinkmind.world` and verify it from the email Brevo sends.
   Best: also **authenticate your domain** (plinkmind.world) in Brevo, so emails don't go to spam. Brevo shows the DNS records to add.
3. **SMTP & API → API keys → Generate a new API key**. Copy it.

## Step 3 — Secrets in Supabase (3 min)

Supabase → **Edge Functions → Secrets** (or *Project Settings → Edge Functions*), add:

| Name | Value |
| --- | --- |
| `BREVO_API_KEY` | the key from Brevo |
| `SITE_URL` | your Vercel address, e.g. `https://plinkmind-sales.vercel.app` |
| `CRON_SECRET` | any long random text you make up, e.g. `pm-7Kq2x9Lw4vR8` |

## Step 4 — Deploy the functions (10 min)

Supabase → **Edge Functions**. For each function, paste every file from its folder, deploy, then turn **Verify JWT OFF** in its settings (each function checks access itself).

| Function | Files (from `supabase/functions/…`) |
| --- | --- |
| `chat` (update) | `chat/index.ts`, `chat/bot.ts` |
| `finder` (new) | `finder/index.ts`, `finder/feeds.ts`, `finder/match.ts` |
| `notify` (new) | `notify/index.ts` |

With the CLI instead:
```
supabase functions deploy chat --no-verify-jwt
supabase functions deploy finder --no-verify-jwt
supabase functions deploy notify --no-verify-jwt
```

## Step 5 — Run it automatically (3 min)

Open `supabase/migrations/006_schedule.sql`, replace `YOUR-PROJECT-REF` (twice) and `YOUR-CRON-SECRET` (twice), then run it in the SQL Editor.
This checks for opportunities every 3 hours and sends call reminders every 5 minutes.

## Step 6 — Settings in the app (3 min)

**Bot knowledge → Email, calls & alerts**:
- **Sender email**: the address you verified in Brevo
- **Team emails for call alerts**: who should get alerts (comma separated)
- **Call times**: e.g. `11:00,15:00,17:00`
- Click **Save settings**, then **Send test alert email** — you should get it within a minute.

On the **Calls** page, click **Turn on desktop alerts** so popups also show when the tab is in the background.

## Step 7 — Add sources (5 min, then anytime)

**Opportunities → Sources**:
- Four Freelancer.com searches are already added.
- Add Google Alerts: the page shows ready search phrases for each offering and the 4 steps (google.com/alerts → Show options → *Deliver to: RSS feed* → copy the RSS link → **Add source**).
- Click **Test** on a source to see what it would find.

Then click **Find now**.

---

## Daily use

1. **Opportunities → New**: read the best matches first. **Write email** → check → **Send**. Not a fit → **Not relevant**.
   For Freelancer projects, use **Copy reply** and **Open source** (you reply on Freelancer itself).
2. Someone books a call → popup + email → it's in **Calls**. Click the phone number to call.
3. After the call: **Done** (or **Missed** / **Reschedule**). Move the lead forward in **Leads pipeline**.
4. If someone replies "no": open the opportunity in **Contacted** → **They said no**. The app will never email that address again.

## Good to know

- The finder reads only public pages that allow it (RSS feeds, Freelancer's public API). It does not read LinkedIn, Facebook, Instagram or WhatsApp — they don't allow it.
- Emails are sent one at a time after a person checks them, up to the daily limit in settings. This keeps plinkmind.world out of spam folders and respects India's DPDP Act.
- More matches: add more Google Alerts, add **Finder keywords** to each offering, or lower the **minimum match %**.
