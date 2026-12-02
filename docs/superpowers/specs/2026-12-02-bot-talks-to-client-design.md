# Design: the bot talks to the client, start to finish (Gmail)

Date: 2 Dec 2026 · Status: waiting for approval

## Why
Opportunities are found and emailed, but no client reply has ever reached the bot. In the live data there were 13 email threads, 0 replies received in the app and 0 leads. Bot settings `inbound_connected = false` and `reply_domain` holds a Gmail address. So every reply went to Gmail, the bot followed up blindly and closed 9 of 13 threads as Waste. The owner wants the bot to hold the whole conversation with each client, and to be able to open any lead and read it.

## Goals
1. Every email to a client (first, follow-ups, replies) goes out from the owner's Gmail and every client reply comes back into the bot, in the same thread.
2. The bot answers every reply itself and keeps the conversation going until a call is booked, the client says no, or the follow-ups run out.
3. When the bot doesn't know an answer (exact price, custom specs, discounts, legal terms), it asks the owner privately, waits, and sends the owner's answer to the client in its own voice. The client only ever talks to the bot.
4. Any real reply turns the opportunity into a lead, with the conversation linked.
5. Each lead shows the full client–bot conversation and a timeline.
6. Emails look professional: HTML with logo and a real signature, plus a plain-text copy.

## Non-goals
- Removing any existing feature, screen or data.
- New sources or changes to the finder or the AI fit check.
- Website chat, WhatsApp, Messenger and Instagram bots (unchanged).
- The outreach-domain / Cloudflare route (option A); not chosen.

## Anti-goals (fails even if it "works")
- The bot invents prices, discounts, dates or promises.
- The same client gets two emails for one event, or a reply is processed twice.
- A reply sits unanswered because the bot silently gave up.
- The Gmail account gets flagged for spam because volume grows too fast.

## Constraints
- Gmail is a consumer account (free Gmail). Sending limit about 500 a day; cold outreach should stay far below (start 20 a day).
- Supabase Edge Functions: SMTP and IMAP from them are unreliable, so all Gmail access goes over the **Gmail API (HTTPS)**.
- Google OAuth: an app left in "Testing" loses its refresh token after 7 days. The Google Cloud project is set to **"In production", unverified, personal use** (under 100 users, the owner clicks through Google's "unverified app" warning once). No verification needed.
- Brevo free plan stays for team alerts only.
- Multi-organisation code (`tenant.ts`): every new table has `org_id` and row-level security like the others.
- Wix DNS: no change needed.

## Approaches considered
- **A. Separate outreach domain on Cloudflare + Email Routing.** Most reliable and best deliverability; costs a domain and setup. Not chosen.
- **B. The owner's Gmail via the Gmail API. ← chosen by the owner.** No new domain; replies stay in the same Gmail thread; sending from Gmail itself is authenticated by Google. Trade-offs: replies arrive on a poll (every ~2–4 min, not instantly), Gmail's daily limit, risk to the Gmail account if volume grows too fast, one-time Google Cloud setup.
- **C. Move plinkmind.world DNS from Wix to Cloudflare.** Risks the main website and email. Not chosen.

## The design

### 1. Connect Gmail (one time, admin)
- Settings → Bot knowledge → Email gets a **"Connect Gmail"** card.
- The owner creates a Google Cloud project, enables the Gmail API, makes an OAuth client (web), and pastes the client ID and secret (stored in `app_secrets`, server side only).
- "Connect Gmail" opens Google's consent screen (scope `gmail.modify`), the callback in the autopilot function stores the refresh token in `app_secrets` and the Gmail address in `bot_settings.gmail_address`, and sets `bot_settings.email_via = 'gmail'`.
- A step-by-step guide with screenshots-in-words lives in `docs/GMAIL.md`.
- If the token stops working, the bot pauses sending and alerts the team ("Reconnect Gmail").

### 2. Sending
- A new `gmail.ts` (in `_shared`) with `sendGmail({ to, subject, html, text, threadId?, inReplyTo? })` building a MIME message and calling `users.messages.send`. Returns Gmail message id and thread id.
- Autopilot's `brevoSend` becomes `sendToClient`: Gmail when `email_via = 'gmail'`, Brevo otherwise (old behaviour kept).
- `conversations` gets `gmail_thread_id` and `last_gmail_msg_id`. Follow-ups and replies are sent into that thread, so the client sees one conversation.
- Manual "Write email" on Opportunities also goes through `sendToClient` and **creates a conversation**, so its replies reach the bot too.
- Test mode (`autopilot_test_email`) keeps working.

### 3. Receiving (reply polling)
- New orchestrator task **`check_replies`** every 3 minutes (the orchestrator already ticks every 2).
- It calls Gmail `history.list` from the last stored `historyId` (stored in `bot_settings.gmail_history_id`; first run falls back to `messages.list q="in:inbox newer_than:2d"`).
- For each new incoming message whose thread id matches a conversation: extract plain text (prefer text/plain, else HTML stripped), skip our own sent messages, skip messages already processed (`messages.meta.gmail_id` unique per conversation), then call the existing `handleReply(conv, …)`.
- Replies from a different address in the same thread are still accepted (a colleague answering); unknown threads are ignored.
- The message gets a Gmail label "PlinkMind" so the owner can see in Gmail what the bot handled.

### 4. The bot holds the conversation (brain changes)
- **Every real reply makes a lead** (stage `qualified`), including questions, not only "interested"/"book". Bounces, out-of-office and unsubscribes stay as today.
- **"Not now" / "later" / "next quarter"** becomes a new intent `later`: the bot thanks them, asks when to check back, and sets a dated follow-up (lead `next_step_at`, default 30 days). No do-not-contact. Only explicit "not interested / remove me" blocks.
- **Client suggests their own time:** if it falls in working hours and is free, the bot books it (same as picking a slot); otherwise it offers the nearest free slots. No more hand-off for this.
- **No 6-turn limit.** Instead: after 10 bot messages without progress, the bot asks the owner (below).
- **The bot doesn't know → asks the owner** (new intent `ask_owner`):
  1. The bot sends the client a short holding reply ("Good question — let me confirm that with our team and get back to you today.").
  2. A row in new table `owner_questions` (conversation, question, status `open`, created_at).
  3. Alert to the team by email and WhatsApp (existing alert paths) with a link to the conversation.
  4. In AI Conversations the conversation shows an **"Answer for the bot"** box. The owner types the facts; the bot (AI) rewrites them into a reply in the thread's language and tone, checks it with `safeAiReply` (the owner's own numbers count as known), and sends it.
  5. If not answered in 24 h, the bot sends one polite "still checking" note and reminds the owner again.
  - Conversation status stays `bot`; "Take over" still exists for the owner who wants to write directly.
- **Follow-ups:** 3 follow-ups on days 3, 7 and 14 (new defaults; existing settings kept but defaults changed), each with different text. Waste only after the last one.
- The AI prompt (`replyPrompt`) gains: owner answers given earlier in the conversation count as facts; allowed intents include `later` and `ask_owner`.

### 5. Lead pipeline view
- Clicking a lead opens a **lead detail panel** (replacing the plain form as the first view; "Edit" still opens the form) with:
  - the full conversation (all linked conversations, oldest first, client vs bot vs team clearly shown),
  - a **timeline**: opportunity found → emailed → opened → replied → bot's reading of each reply (intent + one-line summary) → owner questions → call booked → stage changes.
- Timeline source: new table `lead_events` (lead_id, kind, text, at), written by autopilot at each step; `email_log` opens are merged in.
- Kanban cards show the last client message and a "Waiting for you" badge when an owner question is open.

### 6. Professional emails
- One template module (`_shared/emailTemplate.ts`) used by autopilot and the manual composer: HTML layout (logo from `bot_settings.logo_url`, body, signature with person's name, title, company, website, phone), plus the plain-text version.
- Signature uses a real person: new settings `signer_name`, `signer_title` (fall back to `sender_name`).
- Subjects rewritten: no "Regarding your requirement:"; short and specific (e.g. "VR lab for Govt. School, Barmer").
- Opt-out line kept, smaller, at the bottom.
- `src/finder/drafts.js` reuses the same wording rules so manual and bot emails match.

### 7. Safety and limits
- Default daily limit 20 new emails via Gmail; replies to clients don't count against it.
- Every send and every received message is logged (`email_log`, `messages`) before the next step, so a crash never resends.
- Unsubscribe and bounce handling unchanged.

## Data changes (one new migration `031_gmail_bot.sql`)
- `bot_settings`: `email_via text default 'brevo'`, `gmail_address text`, `gmail_history_id text`, `signer_name text`, `signer_title text`, `logo_url text`; new defaults `max_followups 3`, `followup_days 3` (schedule 3/7/14 is in code).
- `conversations`: `gmail_thread_id text`, `last_gmail_msg_id text` (+ index on gmail_thread_id).
- `owner_questions`: id, org_id, conversation_id, lead_id, question, answer, status (`open|answered|expired`), created_at, answered_at, answered_by. RLS like other org tables.
- `lead_events`: id, org_id, lead_id, kind, text, meta jsonb, created_at. RLS.
- `install.sql` regenerated.

## Decided by the owner
- Bot handles every conversation; owner is asked privately when the bot doesn't know (option 2).
- Replies through the owner's Gmail (option B).
- Nothing is removed.

## My calls (owner can change)
- Gmail API over HTTPS, not IMAP/SMTP; Google app "In production, unverified, personal use".
- Polling every 3 minutes via the orchestrator.
- Follow-ups at days 3, 7, 14; "later" check-back default 30 days; 24 h reminder for unanswered owner questions; 10-message no-progress guard.
- Daily limit 20 to protect the Gmail account.
- Brevo kept for team alerts and as the fallback sender.

## Left to the builder
- MIME building and HTML-to-text details; Gmail API error handling and backoff.
- Exact wording of the holding, follow-up and "later" emails (professional, short, in the client's language).
- Layout of the lead detail panel within the existing app styles.
- Tests: brain intent tests (later, ask_owner, own-time booking), Gmail poll de-duplication, template rendering.
