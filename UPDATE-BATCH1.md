# Update: Batch 1 advanced features — what to paste where (about 25 minutes)

## What's new

| Feature | Where you see it |
| --- | --- |
| **Tender documents read automatically**: the finder opens the tender PDF and pulls out the budget, last date and officer's email (so the bot can email more tenders) | Opportunities: "Document read" tag, budget, email |
| **Deadline tracker**: "Closes in 2 days" on every opportunity, plus an alert 3 days before good ones close | Opportunities cards, daily email |
| **AI double-check**: Groq reads each new match and removes job posts, news and non-buyers, with a one-line reason | "AI: good fit — …" on cards |
| **Save to PlinkMind button**: a bookmark you click on any LinkedIn, Facebook, Instagram or website post. It saves the post, scores it and writes your reply | Opportunities → Sources (top card) |
| **Hindi / Hinglish**: the bot replies in the client's language | Bot emails |
| **Video link + calendar invite** for every booked call (free Jitsi link, `.ics` invite for Google, Outlook and Apple calendars) | Calls page, client and team emails |
| **Proposal PDF**: AI drafts a proposal from your offering; you edit it and save it as a PDF | Leads → open a lead → **Proposal** |
| **Hot / warm / cold** label with a reason, plus a suggested next step for every lead | Leads cards, **Score leads** button |
| **Next step + date** on each lead, with a reminder that morning | Lead form |
| **Why won / lost**: asked when you move a deal to Won or Lost | Insights |
| **Daily to-do email at 9:15 am**: next steps due, leads waiting 5+ days, tenders closing soon | Your inbox |
| **Weekly report every Monday** with a backup of all leads (CSV) attached | Your inbox, plus Insights → **Email weekly report now** |
| **Source scoreboard**: which platforms bring leads that actually close | Insights |
| **Email open tracking**: "Email opened" on opportunities the bot emailed | Bot knowledge → Autopilot → **Turn on open tracking** |
| **Install as an app** on your phone or computer | Chrome menu → **Install app** / **Add to Home screen** |
| **My leads**: show only leads assigned to you, and **Assign to me** | Leads |

---

## Step 1 — Database (2 min)

Supabase → **SQL Editor**: paste and run each file, in this order:

1. `supabase/migrations/013_advanced.sql`
2. `supabase/migrations/014_advanced_schedule.sql`. First replace `YOUR-PROJECT-REF` (twice) and `YOUR-CRON-SECRET` (twice), the same values you used in 006 and 011.

If you skipped any earlier ones, run them first: 010, 011, 012.

## Step 2 — Edge Functions (15 min)

Supabase → **Edge Functions** → open each function → **Code**. For each file below, replace its contents, or **add a new file** with that exact name if it doesn't exist. Then **Deploy**. Keep **Verify JWT OFF** for all of them.

| Function | Files (all of them) | New files |
| --- | --- | --- |
| `finder` | `index.ts`, `feeds.ts`, `match.ts`, `auto.ts`, `web.ts`, `api.ts`, `smart.ts`, `ai.ts` | `smart.ts`, `ai.ts` |
| `autopilot` | `index.ts`, `brain.ts`, `ai.ts`, `extras.ts` | `extras.ts` |
| `chat` | `index.ts`, `bot.ts`, `ai.ts`, `extras.ts` | `extras.ts` |
| `notify` | `index.ts` | — |

`ai.ts` is the same file in finder, autopilot and chat, and `extras.ts` is the same in autopilot and chat.

## Step 3 — The app (2 min)

Extract the full project zip into your folder (choose **Replace**), then:
```
git add .
git commit -m "batch 1 advanced features"
git push
```
Vercel updates the app in about a minute.

## Step 4 — Switch things on (5 min)

1. **Bot knowledge → Autopilot → Smart features**: check that **AI double-checks** and **Weekly report** are ticked and the **video link** is `https://meet.jit.si/`, then **Save autopilot**.
2. Click **Turn on open tracking**.
3. **Opportunities → Sources**: drag the **Save to PlinkMind** button to your bookmarks bar (Chrome: Ctrl + Shift + B shows the bar).
4. **Leads → Score leads**: every open lead gets hot, warm or cold.
5. **Insights → Email weekly report now** sends a test of the Monday report.

## Quick test

- Open any LinkedIn post, select its text and click your **Save to PlinkMind** bookmark. You should see a match %, the AI verdict and a reply to copy.
- Open a lead → **Proposal** → **Save as PDF**.
- Move a lead to **Won** and type a reason. It appears in **Insights → Why deals were won or lost**.

## Good to know

- The AI double-check uses your Groq key: up to 15 checks per finder run, every 3 hours. That's well within Groq's free limits.
- Tender PDFs: the finder reads at most 8 per run, only from pages that allow it, and only for sources where **"Also read each new item's own page"** is ticked (iDEX has it on). For a state portal, Edit → tick it.
- Jitsi meeting links are free and need no account. To use phone calls only, empty the video link box.
