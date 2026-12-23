# Autopilot — the AI sales bot (setup about 30 minutes, free)

What it does, by itself:

1. **Finds** opportunities (the Opportunity Finder, every 3 hours).
2. **Contacts** every new opportunity with **match ≥ 50%** that has a published email. Mon–Sat, 9:30–18:30 India time, up to your daily limit.
3. **Talks**: reads each reply, answers questions from your Offerings and FAQs, offers 3 free call times, and **books the call**.
4. **Sorts**:
   - **Interested / call booked** → added to **Leads** with name, email, phone and organisation. You get an in-app alert and an email.
   - **"No" / not interested / no reply after a follow-up** → **Waste**. That address is never emailed again.
   - **Something the bot can't answer** → "Needs you". You get an alert, and you reply from the Inbox.

The bot only contacts opportunities with an email in the post. Ones without an email (most news and Freelancer items) stay in **New** as *"No email found"*, and you contact them on the source site.

---

## Step 1 — Database (2 min)

Supabase → **SQL Editor** → run `supabase/migrations/010_autopilot.sql`.

## Step 2 — Deploy the function (5 min)

Supabase → **Edge Functions → Deploy a new function → Via Editor**, name it **`autopilot`**, and create 3 files with the contents from `supabase/functions/autopilot/`:

- `index.ts`
- `brain.ts`
- `ai.ts`

Deploy, then **Settings → Verify JWT: OFF**. It uses the same secrets you already have: `BREVO_API_KEY`, `CRON_SECRET`, `SITE_URL`.

Also **redeploy**:

- **`chat`** with 3 files: `index.ts`, `bot.ts` and the new `ai.ts`. The website chatbot now uses the AI for questions it doesn't understand.
- **`finder`** with its 6 files. When Autopilot is on, leads only come from people who reply with interest.

## Step 3 — Run it every 15 minutes (2 min)

Open `supabase/migrations/011_autopilot_schedule.sql` and replace `YOUR-PROJECT-REF` and `YOUR-CRON-SECRET`, the same values as in 006. Then run it in the SQL Editor.

## Step 4 — Test safely first (5 min)

**Bot knowledge → Autopilot**:

1. Tick **Autopilot ON**.
2. Put **your own email** in **Test mode**. Every bot email then goes to you, with `[TEST → real address]` in the subject.
3. **Save autopilot**, then **Run bot now**. Check your inbox.
4. Reply to one of those test emails, e.g. "Yes interested, call me on 98xxxxxxxx". Paste your reply in **Inbox → that conversation → Add their reply**. The bot answers and offers times. Paste "2" and the call is booked in **Calls**.
5. When you're happy, **empty the Test mode box** and Save. The bot now writes to real clients.

## Step 5 — The AI model (optional)

Without AI the bot uses simple rules. It understands yes / no / a picked time / out-of-office, and passes questions to you. With a free AI model it also answers questions and writes a personal first line. Safety rules always apply: no invented prices or links, and "unsubscribe" always wins.

**Option A — Ollama on your own computer (free, private)**

1. Install Ollama from ollama.com, then run `ollama pull llama3.1:8b` (or `qwen2.5:7b`).
2. Supabase can't reach your computer's `localhost`, so share it with a free Cloudflare tunnel:
   ```
   cloudflared tunnel --url http://localhost:11434 --http-host-header="localhost:11434"
   ```
   It prints an address like `https://grape-lake.trycloudflare.com`.
3. In **Bot knowledge → Autopilot → AI address**, enter that address followed by `/v1`. Set **Model name** to `llama3.1:8b`, leave the key empty, and click **Test AI**.

> Keep the computer on while you want AI replies. A quick tunnel gets a new address each time you start it, so update the AI address after a restart. When the AI can't be reached, the bot falls back to the simple rules, so nothing stops.
> Anyone who knows the tunnel address can use your Ollama, so don't share it.

**Option B — a free cloud API (no computer needed)**

Any OpenAI-compatible service works. Paste its address, model name and key:

| Service | AI address | Notes |
| --- | --- | --- |
| Groq | `https://api.groq.com/openai/v1` | Free plan with rate limits; pick a model from their list |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | Free plan with limits; check Google's terms for how free-plan data is used |
| OpenRouter | `https://openrouter.ai/api/v1` | Some models are free |

The key is stored on the server only. The app just shows "key saved".

## Step 6 — Replies reach the bot by themselves (optional, 15 min + DNS wait)

Without this step, clients' replies land in your sender inbox and you paste them in the Inbox. To make it fully automatic:

1. At your domain provider, where plinkmind.world's DNS is managed, add 2 **MX** records for **`reply.plinkmind.world`**:

   | Host / name | Type | Priority | Value |
   | --- | --- | --- | --- |
   | `reply` | MX | 10 | `inbound1.sendinblue.com.` |
   | `reply` | MX | 20 | `inbound2.sendinblue.com.` |

2. plinkmind.world must be verified in Brevo (**Senders, domains → Domains**).
3. Wait for DNS (up to a few hours). Then in **Bot knowledge → Autopilot**, enter `reply.plinkmind.world` as the **Reply address domain**, **Save**, and click **Connect replies**.

Each email now carries its own reply address (`r-…@reply.plinkmind.world`), so every reply goes straight to the right conversation.

> Brevo doesn't say which plans include inbound parsing. If **Connect replies** shows a plan error, keep pasting replies. Everything else still works.

---

## Daily use

- **Opportunities → Bot talking**: who the bot is emailing or talking to. **Needs you** = open the conversation and reply.
- **Delete many at once**: tick the boxes on the cards (or **Select all**) → **Delete**. Deleted ones never come back in future searches. Needs `012_delete_opportunities.sql`.
- **Opportunities → Waste**: said no, never replied, or bounced. Click **Not waste** if the bot got it wrong.
- **Leads**: interested people with their contact details. **Calls**: booked calls, with popup and email reminders.
- **Inbox**: every email conversation. **Send email** replies as your team, and the bot stops for that conversation. **Add their reply** lets the bot answer a pasted reply.

## Good to know

- Emails come from your Brevo sender and are signed as **"PlinkMind Sales Assistant"**. You can change the name in settings.
- Every first email and follow-up ends with *"reply 'no' and we won't email you again"*. Anyone who says no or unsubscribe is added to do-not-contact for good.
- Limits keep plinkmind.world out of spam folders: the daily limit (start at 20), working hours only, 5 new emails per run, and one conversation per address. Raise them slowly.
- The bot never invents prices. It only quotes a price written in **Offerings → Price range** or an FAQ. Keep those up to date: they are what the bot knows.
