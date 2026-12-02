# The bot talks to clients through your Gmail

With Gmail connected, the bot:

- sends every email to clients **from your Gmail** (first email, follow-ups, replies), in one thread per client;
- reads the client's replies **every 3 minutes** and answers them itself;
- turns **every real reply into a lead**, with the whole conversation on the lead (Leads → click a lead);
- when it doesn't know something (an exact price, custom specs, a discount), sends the client a short
  "let me confirm with our team" reply and **asks you** (alert + *Conversations → Bot asks you*).
  You type the facts; the bot sends the answer in its own words, keeping your numbers exactly.
- "Not now" → the bot checks back on the date they mention (or in 30 days) instead of giving up;
- no reply → follow-ups on day 3, 7 and 14, then Waste. A late reply reopens the conversation.

Brevo is still used for team alerts if you have a Brevo key; without one, alerts also come from Gmail.

---

## 1. Google Cloud (one time, about 15 minutes)

Use the **same Google account as the Gmail the bot will send from**.

1. Open <https://console.cloud.google.com/> → project picker (top left) → **New project** → name it `PlinkMind Sales` → **Create**, and select it.
2. **APIs & Services → Library** → search **Gmail API** → **Enable**.
3. **APIs & Services → OAuth consent screen** (called *Google Auth Platform* in newer consoles) → **Get started**:
   - App name: `PlinkMind Sales`; user support email: your Gmail.
   - Audience: **External**.
   - Contact email: your Gmail → **Create**.
4. **Audience** → under *Test users* add your Gmail. Then press **Publish app** → **Confirm**.
   The status must say **In production**. (Left in *Testing*, Google cuts the bot off after 7 days.)
   Google will not review the app: it is only for your own account, so this is fine.
5. **Clients** (or **Credentials → Create credentials → OAuth client ID**):
   - Application type: **Web application**, name `PlinkMind Sales bot`.
   - **Authorised redirect URIs → Add URI**:
     `https://YOUR-PROJECT-REF.supabase.co/functions/v1/autopilot/gmail_callback`
     (the app shows this exact address with a **Copy** button in step 2 below).
   - **Create**. Copy the **Client ID** and **Client secret**.

## 2. In the app

**Settings → Bot knowledge → Email & calls → Send and reply from Gmail**

1. Paste the Client ID and Client secret → **Save**.
2. **Connect Gmail** → choose your Gmail. Google says *"Google hasn't verified this app"*:
   click **Advanced → Go to PlinkMind Sales (unsafe)** → tick the Gmail permission → **Continue**.
   This warning is normal for an app you made for yourself.
3. You come back to the app: *"Gmail connected: you@gmail.com"*.
4. Below, fill **Person who signs the emails**, **Their title** and (optional) **Logo for emails** → **Save**.
5. **Send me a test email**: check how it looks in your inbox.

## 3. Test before real clients

1. **Bot knowledge → Autopilot**: put your own second email address in **Test mode: send every bot email to this address instead** and save.
2. **Run bot now**. The first email arrives at your test address (subject starts with `[TEST → client@…]`).
3. Reply to it from the test address, e.g. *"What would it cost for 20 schools?"*
4. Wait 3 minutes (or **Check replies now**). In **Conversations** you see your reply, the bot's
   holding answer, and the yellow **The bot needs your answer** box. Answer it; the bot replies.
5. Reply again *"OK, can we talk Monday 4 pm?"* → the bot books the call (Calls) if that time is free.
6. Open **Leads** → the lead → **Conversation** and **Timeline**.
7. Empty the test-mode address and save. The bot now writes to real clients.

## Limits and safety

- Gmail allows about 500 emails a day. Keep **Autopilot → Max bot emails per day** at **20** for the first two
  weeks, then raise slowly (40, 60…). Sudden volume from a new sender looks like spam to Google.
- Replies to clients don't count against the daily limit.
- If Google access stops (password changed, access removed), the bot pauses, you get an alert
  **Reconnect Gmail**, and pressing **Connect Gmail** again fixes it.
- To stop: **Disconnect** (the bot goes back to Brevo).
