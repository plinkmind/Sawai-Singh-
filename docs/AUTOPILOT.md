# Autopilot: automatic emails (the AI Sales Representative)

What it does, by itself:

1. **Contacts** each new opportunity or organisation with a high enough match % and a verified or checked email. Mon–Sat, 9:30–18:30 India time, up to the daily limit, at most 5 new emails per run.
2. **Talks**: reads each reply, answers questions from the offerings and FAQs, offers 3 free call times and **books the call** (with a calendar invite from the company and an optional video link).
3. **Follows up** once, then moves silent ones to **Waste**.
4. **Sorts**: interested or call booked → **Leads** (with an alert and an email to the team); "no" or unsubscribe → **Waste** and the do-not-contact list, never emailed again; a question it can't answer → **Needs you**, and the team replies from AI Conversations.

Every email ends with "reply 'no' and we won't email you again". The bot never invents prices: it only quotes a price written in **Offerings → Price range** or an FAQ.

---

## 1. Before switching it on

- **Email** works: **Settings → Bot knowledge → Email & calls** has a sender address verified in Brevo, ideally on an authenticated domain ([INSTALL.md](INSTALL.md) step 6), and **Send test alert email** arrives.
- **The `SITE_URL` secret** is set (emails link to the chatbot for booking).
- **Offerings, prices and FAQs** are filled in: they are what the bot knows.

## 2. Test mode first

**Bot knowledge → Autopilot**:

1. Tick **Autopilot ON**.
2. Put **your own email** in **Test mode**. Every bot email then goes to you, with `[TEST → real address]` in the subject.
3. **Save**, then **Run bot now**, and check your inbox.
4. Reply to a test email (e.g. "Yes interested, call me on 98xxxxxxxx") and paste it into **AI Conversations → that conversation → Add their reply**. The bot answers and offers times; reply with one and the call appears in **Meetings**.
5. When you're happy, empty **Test mode** and Save. The bot now writes to real people.

Start with a daily limit of about 20 and raise it slowly: it protects your domain's reputation.

## 3. The AI model (recommended)

Without AI the bot uses rules: it understands yes, no, a chosen time and out-of-office, and passes questions to you. With an AI model it answers questions, writes a personal first line, leads chatbot conversations and checks unclear matches. Safety rules always apply.

Any OpenAI-compatible service works. In **Bot knowledge → Autopilot**: the **AI address**, the **model name** and the **key** (stored on the server only), then **Test AI**.

| Service | AI address | Notes |
|---|---|---|
| Groq | `https://api.groq.com/openai/v1` | Free plan with rate limits |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | Free plan with limits; check Google's terms on free-plan data |
| OpenRouter | `https://openrouter.ai/api/v1` | Some models are free |
| OpenAI, others | their OpenAI-compatible address | Paid |
| Ollama on your own computer | your tunnel address + `/v1` | Free and private; the computer must stay on and reachable (e.g. a Cloudflare tunnel) |

When the AI can't be reached, the bot falls back to the rules, so nothing stops. The Health Monitor reports an AI that keeps failing (wrong key, no credit).

## 4. Replies reach the bot by themselves (optional)

Without this, replies land in the sender's inbox and you paste them into AI Conversations. To make it automatic:

1. At the domain's DNS provider, add two **MX** records for a sub-domain such as `reply.yourcompany.com`: `reply` MX 10 `inbound1.sendinblue.com.` and `reply` MX 20 `inbound2.sendinblue.com.`
2. The main domain must be verified in Brevo.
3. After DNS has updated (up to a few hours): **Bot knowledge → Autopilot → Reply address domain** = `reply.yourcompany.com` → **Save** → **Connect replies**.

Each email then carries its own reply address, so every reply goes straight to its conversation. If **Connect replies** shows a plan error, your Brevo plan doesn't include inbound email: keep pasting replies; everything else works.

## Daily use

- **Opportunities → Bot talking**: who the bot is writing to. **Needs you**: open the conversation and reply (the bot then stops for that conversation).
- **Opportunities → Waste**: said no, didn't reply, or bounced. **Not waste** if the bot got it wrong.
- **Leads** and **Meetings**: interested people and booked calls, with reminders before each call.
- **Settings → Email performance**: opens, clicks and replies per email step.
