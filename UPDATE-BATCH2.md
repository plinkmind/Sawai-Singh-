# Update: Batch 2 — contact-only results, free client search, Get started (about 15 minutes)

## What's new

| Feature | Where you see it |
| --- | --- |
| **Only results with a contact**: nothing is saved unless it has an email or a phone number (on by default) | Everywhere. Switch: Get started → step 3, or Bot knowledge → Company |
| **OpenStreetMap client search — free, no API key**: real schools, colleges, hospitals, clinics, builders, hotels, museums, malls, event venues, factories, government offices and NGOs in your cities, with their listed phone / email / website | Find clients → "Where to look" (now the default) |
| **Get started page**: add your website, what you sell (and who buys it) and your cities. The app creates the client searches by itself and shows a live "is everything working?" check | Sidebar → Get started |
| **Sources page**: every source in one clear page — automatic searches, ready-made platforms, your sources with status, add your own, Save button | Sidebar → Sources |
| **Bot knowledge in tabs**: Company · Chatbot · Email & calls · Autopilot · Channels | Sidebar → Bot knowledge |
| **"Only with email or phone" filter** on Opportunities (on by default) | Opportunities toolbar |

---

## Step 1 — Database (1 min)

Supabase → **SQL Editor** → paste and run `supabase/migrations/018_contact_rule_setup.sql`.
(If you skipped any earlier file, run those first, in number order.)

## Step 2 — Redeploy the `finder` function (5 min)

Only `finder` changed. Two of its files are different: `index.ts` and `prospects.ts`.

**With the Supabase CLI:**
```bash
supabase functions deploy finder --no-verify-jwt
```

**In the browser:** Supabase → **Edge Functions** → `finder` → **Code** → replace the contents of `index.ts` and `prospects.ts` with the files from `supabase/functions/finder/` → **Deploy**. Keep **Verify JWT OFF**.

## Step 3 — The app (2 min)

Push to GitHub as usual; Vercel updates in about a minute. (If Vercel says the commit author isn't a team member, see the fixes in the chat: the Vercel owner clicks **Deployments → ⋯ → Create Deployment → main**.)

## Step 4 — Set it to work (5 min)

Open **Get started** in the app and go through the 5 steps:

1. **Your company** — type your website, click **Read my website**, tick the offerings it finds.
2. **What you sell** — for each offering, fill **Who buys it**, e.g. *CBSE schools, engineering colleges, hospitals, real estate developers*.
3. **Where you sell** — your cities or states, e.g. *Jaipur, Delhi, Bengaluru, Kerala*. About 60 big Indian cities (old names like Bangalore, Bombay, Gurgaon too) and every state are built in. Keep **Only keep results with a way to contact them** ticked.
4. **Start finding clients** — creates the searches and runs the first one so you see results straight away.
5. **Autopilot** — sender email (verified in Brevo), a test email address for the first days, then **Autopilot ON**.

The status box at the top turns green item by item. If **Automatic schedule** stays grey or orange, `006_schedule.sql` isn't running (README, section 3).

---

## How the automatic search now works

Every 3 hours (the schedule from `006_schedule.sql`):

1. **News, tenders and platforms** on the Sources page are read. Matches **without an email or phone are skipped** before the AI check, so no AI quota is wasted. Freelancer.com is skipped while the rule is on, because it never shows the client's contact details.
2. **One client search** from Get started / Find clients runs (each repeats weekly, finding only organisations it hasn't seen before). OpenStreetMap lists the organisations; for ones without an email the app reads their own website's contact page (up to 15 per search), then checks the email domain really receives mail.
3. Autopilot (if on) emails every new match with a working email, answers replies and books calls. Phone-only organisations wait for you on Opportunities — or **Download CSV** and call them.

## Good to know

- **OpenStreetMap coverage varies.** Big cities have many organisations with phone numbers; emails are listed less often, which is why the app also reads each organisation's website. Kinds of clients the map can't list (e.g. "brands", "mining companies") are shown under step 4 — search those on **Find clients** with a free Serper key (2,500 Google Maps searches, no card).
- **Map data © OpenStreetMap contributors** (ODbL licence). The app makes one map request per search and reads only pages websites allow (robots.txt).
- **LinkedIn, Facebook, Instagram** don't allow automatic reading. Use the **Save to PlinkMind** button (Sources → 5) while you browse, or import a CSV from Sales Navigator on Find clients.
- To see results without contact details again, untick the rule in **Bot knowledge → Company**.
