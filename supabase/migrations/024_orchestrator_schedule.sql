-- 024: run the orchestrator every 2 minutes.
-- Run AFTER deploying the "orchestrator" function (and redeploying chat, finder, notify, autopilot).
--
-- BEFORE running, replace the two values marked ← below (keep the quotes):
--   YOUR-PROJECT-REF   → from your Supabase URL: https://YOUR-PROJECT-REF.supabase.co
--   YOUR-CRON-SECRET   → exactly the text saved as the CRON_SECRET function secret
--                        (Supabase → Edge Functions → Secrets). It is NOT an API key:
--                        not the publishable key, not the anon key, not the service key.
--
-- This file refuses to run while a placeholder is still there, or when an API key was
-- pasted as the secret. Never save this file with your real secret in it (don't commit it,
-- don't share it): paste the secret only in the Supabase SQL editor.
--
-- The orchestrator starts the finder, the autopilot and the reminders itself, per
-- organisation, as agent tasks. So the three old schedules are removed here (otherwise
-- the same work would run twice). The daily to-do email and the Monday report (014) stay.
--
-- To go back: run 006_schedule.sql and 011_autopilot_schedule.sql again, then
--   select cron.unschedule('plinkmind-orchestrator');

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
declare
  project_ref text := 'YOUR-PROJECT-REF';   -- ← replace
  cron_secret text := 'YOUR-CRON-SECRET';   -- ← replace
begin
  if project_ref like 'YOUR-%' or cron_secret like 'YOUR-%' then
    raise exception 'Replace YOUR-PROJECT-REF and YOUR-CRON-SECRET at the top of this file first. Nothing was changed.';
  end if;
  if project_ref !~ '^[a-z0-9]{15,30}$' then
    raise exception 'The project ref is only the first part of your Supabase URL (20 letters and digits), without https:// or .supabase.co. Nothing was changed.';
  end if;
  if cron_secret ~ '^(sb_publishable_|sb_secret_|eyJ)' then
    raise exception 'That is a Supabase API key, not the CRON_SECRET. Use the text saved as the CRON_SECRET function secret. Nothing was changed.';
  end if;
  if length(cron_secret) < 24 then
    raise exception 'The CRON_SECRET is too short to be safe. Save a new random one (32+ characters) as the function secret, then use it here. Nothing was changed.';
  end if;

  perform cron.unschedule(jobname) from cron.job
   where jobname in ('plinkmind-orchestrator', 'plinkmind-finder', 'plinkmind-autopilot', 'plinkmind-reminders');

  perform cron.schedule(
    'plinkmind-orchestrator',
    '*/2 * * * *',
    format(
      $job$
      select net.http_post(
        url := %L,
        headers := %L::jsonb,
        body := '{"action": "tick"}'::jsonb,
        timeout_milliseconds := 60000
      );
      $job$,
      'https://' || project_ref || '.supabase.co/functions/v1/orchestrator',
      jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', "YFk0tRUDphvN47FPmeV5k1rOdzvqatnX5tTzKEWsiVI")::text
    )
  );
end $$;

-- ───────────── check that it works (run these a few minutes later) ─────────────
-- 1. The job exists and is active:
--      select jobname, schedule, active from cron.job where jobname = 'plinkmind-orchestrator';
-- 2. The orchestrator answers 200. A 401 means the secret here and the CRON_SECRET
--    function secret are different:
--      select created, status_code, left(content, 200) from net._http_response order by created desc limit 5;
-- 3. The agents really ran:
--      select agent, kind, status, finished_at from agent_tasks order by created_at desc limit 10;
