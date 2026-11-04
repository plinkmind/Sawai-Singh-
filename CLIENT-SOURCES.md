# Where PlinkMind finds clients — all sources, and how each one is connected

| # | Source | How it's connected | What you need | Cost |
| --- | --- | --- | --- | --- |
| 1 | **Google Maps** | **Find clients** → "Google Maps (Places API)", or "Maps via Serper" (no card) | Google Places key **or** Serper key | Google: free allowance, then paid · Serper: 2,500 free searches |
| 2 | **Apollo.io** | **Find clients** → "Apollo.io — decision makers": search by job title (Principal, Director…) + city + kind of organisation; reveals work emails | Apollo API key (free accounts need a work email) | Search is free; each revealed email uses 1 credit (limit set in Keys) |
| 3 | **Upwork** | **Save to PlinkMind** button on Upwork job pages. Optional: an official API connection after Upwork approves your API key request (see below) | Upwork account | Free |
| 4 | **LinkedIn Sales Navigator** | **Save to PlinkMind** button while you browse. Lists you keep yourself can be brought in as a CSV via **Find clients → Import a list** | Sales Navigator account | Free in the app |
| 5 | **Indeed / Wellfound / career pages** | **Opportunities → Sources → Connect an API → "Google Jobs via SerpApi"**: job posts Google collects from Indeed, LinkedIn, Naukri, Wellfound and company career pages. Single career pages: **Add any platform** | SerpApi key | SerpApi free plan has a small monthly allowance |
| 6 | **Clutch and niche directories** | **Add any platform** for directories that allow it; **Import a list** for directory exports you're allowed to use; get PlinkMind *listed* on Clutch so buyers find you | — | Free |
| 7 | **Google Search / SerpApi / Serper** | **Connect an API** → "Serper (Google web search)" and "Serper (Google News)" for posts like "looking for VR lab vendor"; SerpApi template was already there | Serper key (same one as #1) | 2,500 free Serper searches |
| 8 | **XR Bazaar** | It's a directory of XR studios like PlinkMind (Lenslist), so it lists your peers, not buyers. **List PlinkMind there** so companies looking for XR work find you. If it opens a job board, add that page with **Add any platform** | — | Free |

Everything found goes through the same checks: every email is checked, invalid ones are never used, and **Autopilot** only writes to verified or checked addresses. Each email has the "reply no and we won't email again" line.

---

## Why some platforms are "Save button" only

- **LinkedIn / Sales Navigator**: LinkedIn's user agreement forbids bots and automated copying, and it bans accounts for it. LinkedIn has no public API for Sales Navigator leads; that access is only for approved partner companies. The **Save to PlinkMind** button keeps you in control: you browse, then one click saves the lead and writes your reply.
- **Upwork**: automated scraping is against Upwork's terms, and its old job RSS feeds were turned off. Upwork has an official API, but you must **apply for an API key** (upwork.com/developer → Request API key) and Upwork reviews every request. If they approve yours, send me the details and I'll connect it as a source.
- **Indeed / Wellfound**: neither offers a public job-search API, and both forbid scraping. Google Jobs (via SerpApi) is the allowed route, because Google already collects these listings.
- **Clutch**: its terms forbid scraping, and it lists agencies (sellers) rather than buyers. Its value for PlinkMind is a **profile with reviews**, so buyers find you.

---

## Setup — new keys (10 min)

**Serper (free, no card) — for Maps search, web search and Google News**
1. serper.dev → sign up → copy your **API key**.
2. Paste it in **Find clients → Keys → Serper API key** and click **Save**. For web/news search, add it in **Opportunities → Sources → Connect an API → Serper (Google web search)** too, with search words like `looking for VR lab vendor, need 360 virtual tour, drone survey quotation`.

**Apollo.io — decision makers**
1. Sign up at apollo.io with your **work email** (e.g. you@plinkmind.world). Free accounts with Gmail can't use the API.
2. **Settings → Integrations → API → Create new key**. Paste it in **Find clients → Keys → Apollo.io API key**.
3. Set **Apollo credits per month** to what your plan allows. The app stops revealing emails at that number.
4. **New search → Where to look: Apollo.io**. Example: titles `Principal, Director` · kind `CBSE school` · city `Jaipur`.

**Import a list (CSV)**: in Excel or Google Sheets, make the first row column names like **Name, Company, Email, Website, Title, Phone, City**. Save as CSV, then go to **Find clients → Import a list**. Only import lists you're allowed to use: your own event sign-ups, leads you noted yourself, or exports from tools you pay for.

## Install this update (10 min)

1. Supabase → **SQL Editor** → run `supabase/migrations/017_more_sources.sql`.
2. **Edge Functions**:
   - **finder**: paste all 9 files (`prospects.ts` and `index.ts` changed), then Deploy.
   - **autopilot**: paste its 4 files (`index.ts`, `brain.ts` changed), then Deploy.
3. Extract the project zip (**Replace**), then `git add .`, `git commit -m "more client sources"` and `git push`.
