# Design: Companies owner screen (selling PlinkMind Sales to companies)

Date: 3 Dec 2026 · Status: waiting for approval

## Why
The owner sells the software to other companies. For each customer the owner creates a login (email + password) and hands it over; the customer signs in to a fresh, empty workspace and uses it with their own keys.

## Goals
1. The owner creates a company: company name, admin name, admin email, starting password → the login works immediately (no email confirmation) and opens an empty workspace (own settings, agents stopped).
2. The owner sees all companies: name, admin email, team size, created, last sign-in, leads and opportunities counts, enabled/disabled.
3. Disable / Enable a company: disabled = nobody in it can sign in or see data, its scheduled agents and bot stop. Nothing is deleted. Enable restores it exactly.
4. Reset a company admin's password.
5. Nobody can create an account from the login page any more.
6. Each company uses only its own keys: the server's Brevo key is no longer a fallback for other companies.

## Non-goals
Billing, plans, usage limits, white-labelling, deleting companies (Clear data already exists inside a workspace), the owner reading a company's data.

## Constraints and existing code
- Multi-company already exists (022): every row has `org_id`; `current_org_id()` drives row-level security; a new auth user without invitation gets a new organisation via trigger `handle_new_team_member`; 023 creates the 9 agents, stopped.
- Company admins add their own staff on Settings → Team (`invite_member`), unchanged.
- The only server-key fallback is `BREVO_API_KEY` in `_shared/email.ts` (AI, Serper, Hunter, Apollo, Google, Gmail keys are already per company).

## Approaches considered
- **A. Owner screen in the app (chosen by the owner).**
- B. Create users in the Supabase dashboard. Rejected: no list, no disable, manual.
- C. Access codes, self-registration. Rejected: less control, leaked codes.

## The design
**Who is the owner:** active admins of the original organisation (`organizations.is_default = true`), i.e. the owner's own PlinkMind company. No extra secret to set up. *(my call)*

**Server (notify function, admin-only + owner check):**
- `owner_companies` → list (from `organizations`, `team_members`, auth users' last sign-in, counts).
- `owner_create_company {company, name, email, password}` → `auth.admin.createUser` with `email_confirm: true`, `app_metadata.plinkmind_company = true`, `user_metadata.company`. The existing trigger creates the organisation, settings and agents. Password ≥ 10 characters.
- `owner_set_company_active {org_id, active}` → sets `organizations.disabled_at`; bans / unbans every login of that company (`ban_duration`); sets `agents_state = 'stopped'` when disabling. The owner's own company can't be disabled.
- `owner_reset_password {org_id, password}` → new password for that company's first admin.

**Database (032_companies.sql):**
- `organizations.disabled_at timestamptz`, `disabled_reason text`.
- `current_org_id()` returns null for a disabled company → row-level security hides all data even for an already open session.
- `allOrgIds` (schedules) skips disabled companies → no bot emails, no finder runs.
- Trigger: a new login with **no invitation and no `plinkmind_company` flag** gets **no organisation** (closed sign-up), even if Supabase's own sign-up switch is left on. The very first login of a brand-new installation still gets one (so a fresh install can start).
- `bot_settings` defaults unchanged.

**App:**
- Settings → **Companies** (only for the owner): table + "New company" form + Disable/Enable + Reset password; shows the login details to copy and send.
- Login page: no "Create account"; text "Ask PlinkMind for your login".
- A disabled company's users see "Your company's access is paused. Contact PlinkMind."
- **Change my password** (new, for everyone): a small form in the user menu (`supabase.auth.updateUser({ password })`), so a customer replaces the starting password on first sign-in. The app does not have this today.

**Keys:** `emailKey()` uses `BREVO_API_KEY` only for the owner's organisation; other companies must save their own Brevo key or use Gmail. Settings shows which key is used.

## Decided by the owner
Option A; each company brings its own Gmail, Brevo and AI keys.

## My calls (owner can change)
- Owner = admins of the original organisation.
- Disable = ban logins + hide data + stop schedules; data kept.
- Minimum password length 10; the owner sends the password, the customer changes it with the new **Change my password** form.
- Closed sign-up enforced in the database trigger, not only in the UI.

## Left to the builder
Table layout in the existing app style; exact counts query; tests for the trigger (closed sign-up, flagged company, invite), disabled `current_org_id`, `allOrgIds` skipping, email key fallback.
