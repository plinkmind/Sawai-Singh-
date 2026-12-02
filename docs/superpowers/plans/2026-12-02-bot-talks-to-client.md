# Bot Talks to Client (Gmail) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** The bot sends from the owner's Gmail, reads every client reply from Gmail, answers it itself (asking the owner privately when it doesn't know), turns every real reply into a lead, and shows the whole conversation on the lead.

**Architecture:** Gmail API over HTTPS (`_shared/gmail.ts`) behind one `sendToClient` in autopilot; a pg_cron job calls autopilot `check_replies` every 3 minutes, which feeds new Gmail messages into the existing `handleReply`. Brain gets two intents (`later`, `ask_owner`) and own-time booking. New tables `owner_questions`, `lead_events`. UI: Gmail card, "Answer for the bot" box, lead detail panel.

**Tech Stack:** Supabase (Postgres, Edge Functions on Deno), React 18 + Vite, Node 22 test runner with `--experimental-strip-types`.

**Spec:** `docs/superpowers/specs/2026-12-02-bot-talks-to-client-design.md`

## Global Constraints
- Gmail access only via `https://gmail.googleapis.com/gmail/v1` and `https://oauth2.googleapis.com/token`; scope `https://www.googleapis.com/auth/gmail.modify`.
- Secrets in `app_secrets`: `google_client_id`, `google_client_secret`, `gmail_refresh_token`. Never sent to the browser.
- Every new table: `org_id uuid not null default default_org_id()`, RLS policy "team access", listed in `TENANT_TABLES`.
- Default `autopilot_daily_limit` 20; follow-ups at days 3, 7, 14 (`max_followups` 3).
- Brevo path keeps working when `email_via = 'brevo'`.
- Edit `_shared/*` then copy into functions with `npm run sync:shared`.

## Review Focus
1. The same Gmail reply seen twice by two polls → processed once (dedupe on Gmail message id).
2. Our own sent message appearing in history → never treated as a client reply.
3. Refresh token revoked → sending pauses, one alert "Reconnect Gmail", no crash loop.
4. Client writes "not right now, maybe in March" → `later`, not blocked.
5. Owner answer containing a price → allowed through `safeAiReply` (owner's facts count as known).

---

### Task 1: Database (031_gmail_bot.sql)
**Files:** Create `supabase/migrations/031_gmail_bot.sql`; regenerate `supabase/install.sql`; modify `_shared/tenant.ts` (add `owner_questions`, `lead_events`).
- [ ] Columns on `bot_settings`: `email_via`, `gmail_address`, `gmail_history_id`, `gmail_error`, `signer_name`, `signer_title`, `logo_url`; defaults `max_followups=3`, `followup_days=3`, `autopilot_daily_limit=20` for rows still at old defaults (1/1/2 included).
- [ ] `conversations`: `gmail_thread_id`, `last_gmail_msg_id`, index on `(org_id, gmail_thread_id)`.
- [ ] Tables `owner_questions`, `lead_events` with RLS; `plinkmind_schedule` re-created with job `plinkmind-replies` `*/3 * * * *` → autopilot `check_replies`; schedule it now if vault secrets exist.
- [ ] `node scripts/build-install-sql.mjs` → prints `32 migrations`… commit.

### Task 2: `_shared/emailTemplate.ts`
**Produces:** `renderEmail(o: { paragraphs: string[]; settings: any; cta?: { label: string; url: string } | null; optOut?: boolean }): { html: string; text: string }`, `signatureLines(settings): string[]`.
- [ ] Test `tests/emailTemplate.test.mjs`: html escapes `<script>`; text contains signer name + title; html contains logo `<img` only when `logo_url` set; opt-out present when `optOut`.
- [ ] Implement; run `npm test`; commit.

### Task 3: `_shared/gmail.ts`
**Produces:** `buildMime(o:{from:string;fromName:string;to:string;subject:string;html:string;text:string;inReplyTo?:string|null;references?:string|null}): string` (base64url-ready raw), `b64url(s:string):string`, `messageText(payload:any): string`, `headerOf(payload:any,name:string): string`, `gmailClient(db): Promise<Gmail|null>` with `send({to,subject,html,text,threadId?,inReplyTo?})→{id,threadId,messageIdHeader}`, `history(startId)`, `getMessage(id)`, `profile()`, `label(id)`; `GmailAuthError`.
- [ ] Tests `tests/gmail.test.mjs`: MIME has `multipart/alternative`, UTF-8 subject encoded `=?UTF-8?B?`, In-Reply-To present when given; `messageText` prefers text/plain, falls back to stripped HTML, decodes base64url.
- [ ] Implement; tests pass; commit.

### Task 4: Brain
**Files:** `supabase/functions/autopilot/brain.ts`; test `tests/brain.test.mjs`.
**Produces:** `Intent` adds `"later" | "ask_owner"`; `Decision.requestedIso: string|null`; `Ctx.ownerFacts: string[]`; `followupEmail(ctx, n: 1|2|3)`; `firstEmail` returns `{subject, paragraphs, cta}`; `holdingReply(ctx)`.
- [ ] Tests: "Not right now, maybe in March" → `later`; "not interested" → `not_interested`; "What is the price for 20 schools?" without AI → `ask_owner`; AI `{intent:"question",reply:"...₹5 lakh..."}` with ownerFacts "₹5 lakh" → kept (safe); subject has no "Regarding your requirement".
- [ ] Implement; tests pass; commit.

### Task 5: Autopilot wiring
**Files:** `supabase/functions/autopilot/index.ts`.
- [ ] `sendToClient(s, conv, {subject, paragraphs|text, cta, attachments})` → Gmail or Brevo; stores `gmail_thread_id`, `last_gmail_msg_id`.
- [ ] Every non-bounce/auto/unsubscribe reply → `saveLead` (stage `qualified`); `lead_events` written at emailed / replied / intent / owner question / booked.
- [ ] `later`: lead `next_step_at` = +30 d, opportunity `bot_stage='later'`; `ask_owner`: holding reply + `owner_questions` row + alert (email); action `owner_answer {question_id, answer}` sends rewritten reply.
- [ ] Own-time booking when `requestedIso` is free and in hours.
- [ ] Follow-ups at 3/7/14 days; drop the 6-turn hand-off (10-message guard → ask_owner).
- [ ] Cron + user action `check_replies`; actions `gmail_auth_url`, `gmail_callback` (GET redirect from Google), `gmail_disconnect`, `manual_send`.
- [ ] Owner-question 24 h reminder in `run()`.

### Task 6: UI
- [ ] `src/components/GmailSettings.jsx` in Settings → Bot knowledge (client id/secret, Connect, status, signer name/title, logo URL).
- [ ] Inbox: open owner question box "Answer for the bot".
- [ ] `src/components/LeadDetail.jsx`: conversation + timeline; Leads card click opens it; "Edit" opens form.
- [ ] Opportunities composer sends via autopilot `manual_send`.
- [ ] `npx vite build` succeeds.

### Task 7: Docs and verification
- [ ] `docs/GMAIL.md` (Google Cloud steps), `docs/UPGRADE.md` section for 031.
- [ ] `scripts/sync-shared.mjs` restored; `npm test` green; build green.
