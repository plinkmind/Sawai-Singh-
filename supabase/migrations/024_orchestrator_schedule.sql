-- 024: run the orchestrator every 2 minutes.
-- Run AFTER deploying the "orchestrator" function (and redeploying chat, finder, notify, autopilot).
--
-- BEFORE running, replace the two placeholders below (keep the quotes):
--   YOUR-PROJECT-REF   → from your Supabase URL: https://YOUR-PROJECT-REF.supabase.co
--   YOUR-CRON-SECRET   → the same random text you saved as the CRON_SECRET function secret
--
-- The orchestrator now starts the finder, the autopilot and the reminders itself,
-- per organisation, as agent tasks. So the three old schedules are removed here
-- (otherwise the same work would run twice). The daily to-do email and the Monday
-- report (014) stay as they are.
--
-- To go back: run 006_schedule.sql and 011_autopilot_schedule.sql again, then
--   select cron.unschedule('plinkmind-orchestrator');

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobname) from cron.job
 where jobname in ('plinkmind-orchestrator', 'plinkmind-finder', 'plinkmind-autopilot', 'plinkmind-reminders');

select cron.schedule(
  'plinkmind-orchestrator',
  '*/2 * * * *',
  $$
  select net.http_post(
    url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/orchestrator',
    headers := '{"Content-Type": "application/json", "x-cron-secret": "YOUR-CRON-SECRET"}'::jsonb,
    body := '{"action": "tick"}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);
