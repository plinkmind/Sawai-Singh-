# Update: Batch 3 — security, spam limits, tests (about 15 minutes)

## What's new

| Change | Why it matters |
| --- | --- |
| **Chatbot limits per IP address**: 30 messages a minute, 8 new chats per 10 minutes | Before, a script could invent new visitor ids and flood Leads / Inbox and use up AI quota |
| **Webhook keys**: Brevo webhook addresses now carry a key *made from* `CRON_SECRET`, not the secret itself | The real secret no longer shows up in Brevo or function logs |
| **Secrets compared in constant time** | The cron secret can't be guessed from response timing |
| **Optional `ALLOWED_ORIGINS`** | Lock the functions to your app's address |
| **Fix: image names no longer count as emails** (e.g. `logo@2x.png` in a tender or news post) | Such posts could pass the contact rule and the Autopilot would try to email them |
| **Fix: CSV keeps phones like `+91-98290-12345` as typed** | They were getting a `'` in front |
| **Tests + GitHub check** | `npm test` covers who gets kept and emailed, CSV safety, the chatbot's contact pick-up, scoring and security |
| **One copy of shared code** | `ai.ts`, `extras.ts`, `security.ts` live in `supabase/functions/_shared/` |
| **Line endings fixed** (`.gitattributes`) | Windows no longer shows every file as "modified" |

## Step 1 — Database (1 min)

Supabase → **SQL Editor** → run `supabase/migrations/019_rate_limits.sql`.
(Until you do, the chatbot still works; it just skips the IP limits and logs a warning.)

## Step 2 — Redeploy all four functions (5–10 min)

Every function got the new `security.ts`.

**With the Supabase CLI:**
```bash
supabase functions deploy chat --no-verify-jwt
supabase functions deploy finder --no-verify-jwt
supabase functions deploy notify --no-verify-jwt
supabase functions deploy autopilot --no-verify-jwt
```

**In the browser:** for each function, add the new file `security.ts` (copy it from that function's folder) and replace every file that changed:

| Function | Files to replace / add |
| --- | --- |
| `chat` | `index.ts`, `ai.ts`, `extras.ts`, **new** `security.ts` |
| `finder` | `index.ts`, `match.ts`, `smart.ts`, `ai.ts`, **new** `security.ts` |
| `notify` | `index.ts`, **new** `security.ts` |
| `autopilot` | `index.ts`, `ai.ts`, `extras.ts`, **new** `security.ts` |

Keep **Verify JWT OFF**.

## Step 3 — Reconnect the Brevo webhooks (1 min)

In the app: **Bot knowledge → Autopilot** → press **Connect replies** again, and **Reconnect** next to *Email open tracking*. This gives Brevo the new webhook addresses.
The old addresses keep working in the meantime (with a warning in the logs), so nothing breaks if you do this later. Then delete the two old webhooks in Brevo → **Settings → Webhooks**.

## Step 4 (optional) — Lock CORS

Supabase → **Edge Functions → Secrets** → add `ALLOWED_ORIGINS` = your app address, e.g.
`https://sales.plinkmind.world,http://localhost:5173`

## Step 5 — The app

Push to GitHub as usual. The new **check** workflow runs first; if it shows a red ✗, open it to see which test failed.

## For developers

```bash
npm test               # run the tests (Node 22.18+)
npm run sync:shared    # after editing anything in supabase/functions/_shared/
npm run check          # everything: shared files, tests, build
```
