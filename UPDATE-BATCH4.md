# Update: Batch 4 — team roles, lead sharing, bulk actions, email performance (about 20 minutes)

Do **Batch 3 first** if you haven't ([`UPDATE-BATCH3.md`](UPDATE-BATCH3.md)). If you're doing both now, follow the order below; it covers both.

## What's new

| Feature | Where |
| --- | --- |
| **Admin and Rep roles.** Reps sell; only admins change setup, save API keys and delete leads. Enforced by the database and the functions, not just hidden. | Everywhere |
| **Team page**: invite by email, change roles, turn access off, see each person's open / hot leads and wins | Sidebar → Setup → **Team** |
| **Share new leads automatically**: each new lead goes to the next person in turn, with an alert | Team page (off until you switch it on) |
| **Assign leads**: pick a team member, filter Everyone / Mine / Unassigned / a person, avatars on cards | Leads pipeline |
| **Bulk actions**: tick cards or a whole column → move stage, assign, hot/warm/cold, CSV, delete (admins) | Leads pipeline |
| **Email performance**: sent → opened → replied → call booked; by step, offering, kind of contact; best subject lines; advice | Sidebar → Overview → **Email performance** |
| **Your work** card: your open leads, hot ones, overdue next steps, unassigned leads | Dashboard |

**Nobody loses access:** everyone who has a login today becomes an **Admin**. New logins start as **Reps**.

---

## Step 1 — Database (3 min)

Supabase → **SQL Editor**. Run each file, in this order:

1. `supabase/migrations/019_rate_limits.sql` *(Batch 3 — skip if done)*
2. `supabase/migrations/020_team_roles.sql`
3. `supabase/migrations/021_email_performance.sql`

Then run `supabase/checks/verify_batch4.sql`. Every row should say **ok = true**. If one doesn't, the *detail* column says what's wrong.

> ⚠️ **Don't re-run older files (001–018) after 020.** Some of them reset the security rules to "anyone signed in can do anything". If you ever do, just run `020_team_roles.sql` again — the check script spots this ("no wide-open policies left").

## Step 2 — Redeploy all four functions (5–10 min)

**With the Supabase CLI:**
```bash
supabase functions deploy chat --no-verify-jwt
supabase functions deploy finder --no-verify-jwt
supabase functions deploy notify --no-verify-jwt
supabase functions deploy autopilot --no-verify-jwt
```

**In the browser** (Edge Functions → function → Code), replace these files and add `security.ts` where it's new:

| Function | Files |
| --- | --- |
| `chat` | `index.ts`, `ai.ts`, `extras.ts`, `security.ts` |
| `finder` | `index.ts`, `match.ts`, `smart.ts`, `ai.ts`, `security.ts` |
| `notify` | `index.ts`, `security.ts` |
| `autopilot` | `index.ts`, `ai.ts`, `extras.ts`, `security.ts` |

Keep **Verify JWT OFF**. Make sure the `SITE_URL` secret is your app address (the Invite email links there).

## Step 3 — Invite links (1 min)

Supabase → **Authentication → URL Configuration** → **Site URL** = your app address (e.g. `https://sales.plinkmind.world`). Without it, invite emails link to `localhost`.

## Step 4 — The app (2 min)

Push to GitHub. The **check** workflow runs the tests and the build; Vercel deploys as usual.

## Step 5 — Set up your team (5 min)

1. Open **Team**. You're listed as Admin.
2. **Invite** each salesperson as **Rep** (they get an email to set a password). People you already added in Supabase are listed — change their role in the list.
3. Add names, so cards show initials instead of email addresses.
4. Want leads shared out? Tick **Gets new leads** for the people in the rotation, then switch **Share new leads automatically** on.
5. *(Batch 3)* **Bot knowledge → Autopilot** → **Connect replies**, and **Reconnect** next to *Email open tracking*.

---

## What reps can and can't do

| | Admin | Rep |
| --- | :---: | :---: |
| Dashboard, Insights, Email performance | ✓ | ✓ |
| Opportunities, Find clients (searches), Outreach | ✓ | ✓ |
| Inbox, Calls, Leads (add, edit, assign, move) | ✓ | ✓ |
| Delete leads | ✓ | — |
| Get started, Sources, Offerings, Events, Bot knowledge, Website widget | ✓ | — |
| API keys, Brevo / calendar connections, credit limits | ✓ | — |
| Team page | ✓ | — |

Turning someone's **Access** off on the Team page stops them at once — in the app and in every function. Their leads stay assigned until you reassign them (Leads → filter by that person → select the column → **Assign to…**).

## Good to know

- **Email performance** counts sales emails only (Autopilot and Opportunities), not alerts. Emails sent before this update have no step saved; the first one to each contact counts as *first email*, later ones as *follow-ups*.
- "Opened" needs open tracking on (Bot knowledge → Autopilot). Some email apps block tracking images, so the real open rate is usually higher than shown.
- A reply means the contact wrote back after the first email; a call booked means a call linked to that conversation (not cancelled).
