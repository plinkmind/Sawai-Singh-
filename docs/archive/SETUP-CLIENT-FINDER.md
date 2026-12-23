# Find clients — verified organisations, contacted automatically (setup ~20 min)

**What it does:** you say *"CBSE schools in Jaipur"* (or *"real estate developers in Pune"*, *"multispeciality hospitals in Lucknow"*…).

1. **Google Maps** finds real, operating organisations of that kind. Closed ones are skipped.
2. The app opens **each organisation's own website** (contact and about pages) and takes its **official email and phone**.
3. If the website shows no email, **Hunter.io** looks one up for that website's domain. It prefers role addresses like admissions@ or info@.
4. Every email is **checked**:
   - **Verified email**: Hunter confirmed the mailbox exists.
   - **Checked email**: the address is published on their own website, and their domain receives mail.
   - **Email doesn't work**: not kept, and never emailed.
5. The organisation appears in **Opportunities** with an **Organisation** tag. **Autopilot** sends verified ones a short **introduction email**: "I'm reaching out because ABC Public School could benefit from…". It handles replies, books calls, sends one follow-up, then moves silent ones to Waste. Each search repeats every week (or 2 weeks, or a month) and only adds organisations it hasn't seen before.

> Google's terms only allow apps to keep the **place ID** from Google Maps. So the app never saves names, phones or addresses from Google. Everything it keeps comes from the organisation's own website or from Hunter.io.

---

## Step 1 — Install (5 min)

1. Supabase → **SQL Editor** → run `supabase/migrations/016_client_finder.sql`.
2. Supabase → **Edge Functions**:
   - **finder**: paste all **9** files (`index.ts`, `feeds.ts`, `match.ts`, `auto.ts`, `web.ts`, `api.ts`, `smart.ts`, `ai.ts` and the new `prospects.ts`), then **Deploy**.
   - **autopilot**: paste all 4 files (`index.ts`, `brain.ts`, `ai.ts`, `extras.ts`), then **Deploy**.
3. Extract the project zip (**Replace**), then `git add .`, `git commit -m "find clients"` and `git push`.

## Step 2 — Google Places API key (10 min)

> **No card?** Use **Serper** instead (free 2,500 searches): see `CLIENT-SOURCES.md` → Setup → Serper, then choose **Maps via Serper** in New search.


1. Go to console.cloud.google.com. You can use the same project as for Google Calendar.
2. **Billing** → link a billing account. Google Maps Platform requires a card on file. Google gives a free monthly allowance before charging (see Google's pricing page for the current amount).
3. **APIs & Services → Library** → search **Places API (New)** → **Enable**.
4. **APIs & Services → Credentials → Create credentials → API key**. Then click the key → **API restrictions → Restrict key → Places API (New)** → **Save**.
5. **Strongly recommended, so you can never get a surprise bill:** go to **APIs & Services → Places API (New) → Quotas**, find **SearchText requests per day**, and set it to e.g. **30**.
6. In PlinkMind, go to **Find clients → Keys → Google Places API key**, paste it and click **Save**.

How much each search uses: 20 organisations is 1 Google request, 40 is 2 and 60 is 3. A weekly search of 20 schools uses about 4 requests a month.

## Step 3 — Hunter.io key (optional, 3 min)

1. Sign up free at hunter.io → **API** → copy your API key.
2. In PlinkMind, go to **Find clients → Keys → Hunter.io API key**, paste it and click **Save**.
3. The free plan has **50 credits a month**: finding an email costs 1 and checking one costs 0.5. The app stops using Hunter when the monthly number in **Hunter credits per month** is reached. Without Hunter, the finder still works with the emails published on websites.

## Step 4 — Your first search (2 min)

1. Go to **Find clients → New search**. Pick the offering (e.g. Education), the city (Jaipur), and the kind of organisation (tap a suggestion like **CBSE schools**).
2. Leave **Autopilot emails the verified ones** ticked, and click **Save & search now**.
3. You see what was found: names, emails, and whether each is verified. They're now in **Opportunities** with the **Organisation** tag.
4. **First time:** keep **Test mode** on in **Bot knowledge → Autopilot**, so the introduction emails come to you first. When you like them, turn Test mode off.

---

## Good to know

- **Who gets emailed:** only addresses marked **Verified** or **Checked**. Others show "Email not verified", so check them yourself and use **Write email**.
- **Limits:**
  - The bot's **daily email limit** (Bot knowledge → Autopilot) covers tenders and organisations together. Start at 20 a day.
  - The bot sends at most 5 new emails per 15 minutes, only on working days 9:30–18:30 India time.
- **Every email ends with "reply no and we won't email you again"**, and anyone who says no is never contacted again. The finder prefers official role addresses (principal@, admissions@, info@) over personal ones. This keeps you closer to India's data protection law (DPDP) and protects your email reputation.
- **Good searches for PlinkMind:**
  - Education: CBSE schools, international schools, engineering colleges, coaching institutes
  - Healthcare: multispeciality hospitals, nursing colleges, medical colleges
  - Real estate: real estate developers, builders, architects
  - Drone: mining companies, solar power plants, infrastructure construction companies
  - VR/AR marketing: event management companies, advertising agencies, museums, malls
- **To pause a search**, use its pause button. **To stop the bot emailing a search's organisations**, click its robot icon. They then wait in Opportunities for you.
