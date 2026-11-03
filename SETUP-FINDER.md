# Opportunity Finder, Calls & Alerts — setup (about 30 minutes, free)

What you get:

1. **Opportunities**: every 3 hours the app searches Bing News and Freelancer.com automatically for every offering (no setup), plus any Google Alerts you add, scores each result by match % and lists them.
2. **One-click email**: the app writes the email; you check it and click **Send** (through Brevo, from your company address). The opportunity becomes a lead.
3. **Chatbot books calls**: the email's link opens your chatbot, which asks name and phone and offers real call times (Mon–Sat, India time). The call appears in **Calls**.
4. **Alerts**: your team gets an email and an in-app popup (with sound) when a call is booked, and again 30 minutes before the call.

---

## Step 1 — Database (2 min)

Supabase → **SQL Editor** → paste and run `supabase/migrations/005_finder_calls.sql`, then `007_auto_sources.sql`, then `008_connectors.sql`, then `009_api_sources.sql`.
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
| `finder` (new) | `finder/index.ts`, `finder/feeds.ts`, `finder/match.ts`, `finder/auto.ts`, `finder/web.ts`, `finder/api.ts` |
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

## Step 7 — Connect your website and platforms

1. **Offerings → Read my website**: enter plinkmind.world. The app reads your pages and suggests offerings with search keywords. Tick the right ones → **Add**.
2. **Opportunities → Sources → Connect a platform**: click **Connect** on iDEX, CPPP and Defence eProcurement. Each runs a test straight away and shows what it found.
   - If a platform says *robots.txt does not allow…* or *No items found*, that site blocks automatic reading or loads its list with JavaScript; it can't be used, and the others keep working.
3. In **Bot knowledge**, **Add to Leads automatically from match %** (default 70): strong matches go straight into your Leads pipeline.

## Step 7a — Add any platform in one box

**Opportunities → Sources → Add any platform**: paste the address of any page that lists requirements, tenders or projects (a portal, directory, blog, RSS feed or API) and click **Check**. The app finds the best way to read it (the site's own feed if it has one, otherwise the list on the page), shows what it found and how many match your offerings, then **Add this platform**.
- **State tender portals**: pick your state in the *State tender portals* card → **Connect**. 11 states are ready (UP, Rajasthan, MP, Delhi, Haryana, Punjab, Uttarakhand, Kerala, Tamil Nadu, West Bengal, Odisha).
- If it says *needs a login* or *No list found*, the site can't be read automatically (login, JavaScript or robots.txt). Use its API, or a Google Alert with `site:thatsite.com "your keyword"`.

## Step 7b — Connect any platform's API (optional)

**Opportunities → Sources → Connect an API**:
1. Pick a ready platform (IndiaMART enquiries, GNews, NewsAPI, SerpApi, Freelancer with token) or **Custom API**.
   - **IndiaMART** (paid sellers): seller.indiamart.com → Lead Manager → ⋮ → Import/Export Leads → **Pull API** → Generate Key. Every enquiry arrives with name, phone and email and skips the match filter, so the Autopilot bot replies within minutes. Don't click Test twice within 5 minutes (IndiaMART allows one request per 5 minutes).
2. Paste your **API key**. It is stored on the server only; the app shows just "Key saved".
3. Search words: leave empty to use your offerings, or type e.g. `VR lab tender, drone survey`.
4. **Test before saving** shows what the API returns and which fields were used. Then **Save**.
- **Check every (hours)** keeps free API plans within their limits.
- Custom APIs: put `{query}` in the address where the search words go. If the test shows wrong fields, set them under **Advanced**.
- Check each provider's plan and terms (some free plans are for testing only).

## Step 8 — Automatic searches

Open **Opportunities → Sources**. The app creates searches for every active offering by itself (Bing News + Freelancer.com), shown under **Automatic sources**. Nothing to paste.
- More searches: add words in **Offerings → Finder keywords** (e.g. `smart class, atal tinkering`). They become sources on the next run, or click **Update from Offerings**.
- Too noisy? Pause a search with the pause button, or raise the minimum match % in Bot knowledge.
- Optional: add your own Google Alerts under **Your own sources**.

Then click **Find now**.

**Want the app to contact matches and book calls by itself?** See `SETUP-AUTOPILOT.md`.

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
