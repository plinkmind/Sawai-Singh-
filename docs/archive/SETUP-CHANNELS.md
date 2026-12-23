# Messenger, Instagram, WhatsApp & Google Calendar — setup

Your bot answers people on Facebook Messenger, Instagram DMs and WhatsApp exactly like on your website: buttons, answers, call booking and leads. Booked calls also appear in your Google Calendar.

Meta's and Google's screens change their wording from time to time. If a button name doesn't match, look for the closest one.

---

## Part A — Install the update (15 min)

1. Supabase → **SQL Editor** → run `supabase/migrations/015_channels.sql`.
2. Supabase → **Edge Functions**:
   - **chat**: paste all 5 files: `index.ts`, `bot.ts`, `ai.ts`, `extras.ts` and the new `channels.ts`. Deploy, Verify JWT **OFF**.
   - **autopilot**: paste `index.ts` and `extras.ts` (both changed), plus `brain.ts` and `ai.ts`. Deploy.
3. Extract the project zip (**Replace**), then `git add .`, `git commit -m "channels"` and `git push`.
4. In the app: **Bot knowledge → Channels**. Keep this screen open; you'll copy the **Callback URL** and **Verify token** from here.

---

## Part B — Facebook Messenger + Instagram DMs (about 1 hour, then Meta's review)

**You need:** a Facebook Page for PlinkMind, and an Instagram **professional** (business or creator) account linked to that Page.

1. **Create a Meta app.** Go to developers.facebook.com → **My Apps → Create app**, choose the use case for **Messenger** (engage with customers), and select your business.
2. **Connect your Page.** Open the app's **Messenger → API settings** (or "Messenger API Settings") → **Add or remove Pages** → choose the PlinkMind Page → **Generate token**.
   - Better, since this token never expires: **business.facebook.com → Settings → Users → System users → Add** (Admin). Then **Add assets** (your Page and the app) → **Generate token** for your app with these permissions: `pages_messaging`, `pages_manage_metadata`, `pages_show_list`, `instagram_basic`, `instagram_manage_messages`.
   - In PlinkMind, paste it into **Page access token** and click **Save**.
3. **App secret.** In the app, go to **App settings → Basic → App secret → Show**. Paste it into **Meta App secret** and click **Save**.
4. **Webhook for Messenger.** In **Messenger → API settings → Webhooks**, paste the **Callback URL** and **Verify token** from PlinkMind and click **Verify and save**. Then, for your Page, **Add subscriptions** and tick `messages` and `messaging_postbacks`.
5. **Instagram.**
   - In the app, add the **Instagram** messaging product (Messenger API for Instagram). Set up its **Webhooks** with the same Callback URL and Verify token, and subscribe to `messages` and `messaging_postbacks`.
   - In the Instagram app: **Settings → Messages and story replies → Message controls → Connected tools → Allow access to messages: ON**.
6. **Test.** While the app is in **Development** mode, only people with a role on the app (you, plus testers you add under **App roles**) get bot replies. Message your Page or Instagram from your own account. You should get the bot's welcome with buttons, and the chat appears in the PlinkMind **Inbox**.
7. **Go live for everyone.**
   - Complete **Business verification** (business.facebook.com → Security centre).
   - Request **Advanced access** for `pages_messaging` (and `instagram_manage_messages`) through **App Review**. Meta asks for a short screen recording of the bot working; record your test from step 6.
   - When it's approved, switch the app to **Live**. Meta's review usually takes a few days.

**Rules to know:** the bot and your team can only reply within **24 hours** of the person's last message. After that, the app shows a clear message and you should phone them.

---

## Part C — WhatsApp (about 1 hour)

1. In the same Meta app, add the **WhatsApp** product. Under **WhatsApp → API Setup** you get a free **test number**, a **temporary access token** and the **Phone number ID**.
2. **Quick test.**
   - Copy the **Phone number ID** into PlinkMind.
   - Paste the temporary token into **WhatsApp access token** and click **Save**. It lasts 24 hours.
   - Add your own mobile under **To** (recipient numbers) on the API Setup page.
3. **Webhook.** Under **WhatsApp → Configuration → Webhook → Edit**, paste the Callback URL and Verify token, then **Verify and save**. In **Webhook fields**, subscribe to `messages`.
4. Send "Hi" from your phone to the test number. The bot replies with buttons, and a lead is created with your name and number.
5. **Your real number.**
   - Under **API Setup → Add phone number**, add PlinkMind's business number and verify it by SMS or a call. It must not be in use on the normal WhatsApp app, unless Meta offers you the option to connect your WhatsApp Business app number.
   - Then, in PlinkMind, update the **Phone number ID** to the new number's ID.
6. **Permanent token.** Use the system user from Part B. **Add assets** → your WhatsApp account → **Generate token** with `whatsapp_business_messaging` and `whatsapp_business_management`. Paste it into **WhatsApp access token**.
7. **Billing.** Add a payment method in WhatsApp Manager. Your account must use INR billing by 31 Dec 2026.

**Cost:** replies to people who message you are free for the first **1,000 per month** per number. After that Meta charges per message (rates on Meta's pricing page). Messaging someone more than 24 hours after their last message needs a pre-approved template, and costs more. This app doesn't send those, so phone them instead.

**Meta's AI rule (2026):** WhatsApp allows bots that answer questions about your own business, which is what this bot does. General-purpose AI chatbots are not allowed.

---

## Part D — Google Calendar (15 min, free)

Booked calls (from the website, Messenger, Instagram, WhatsApp and the email bot) appear in your Google Calendar with the phone number, topic and video link. If you cancel or move a call on the **Calls** page, the calendar updates too.

1. Go to console.cloud.google.com → **Create project** (e.g. "PlinkMind Sales").
2. **APIs & Services → Library** → search **Google Calendar API** → **Enable**.
3. **IAM & Admin → Service accounts → Create service account** (e.g. `plinkmind-bot`). Skip roles → **Done**.
4. Open it → **Keys → Add key → Create new key → JSON**. A `.json` file downloads. Keep it private.
5. In PlinkMind, under **Bot knowledge → Channels → Google Calendar**:
   - **Calendar ID**: your Gmail address.
   - **Choose key file**: the downloaded `.json`. PlinkMind then shows the service account email.
6. Go to calendar.google.com → **Settings** → your calendar → **Share with specific people** → **Add people** → paste that service account email → choose **Make changes to events** → **Send**.
7. Back in PlinkMind, click **Test Google Calendar**. It should say "Works ✓".

Clients already get a calendar invite by email (`.ics`) with the Jitsi link. Google Calendar is for your own team's calendar.
