-- PlinkMind Sales — run the Autopilot bot automatically every 15 minutes
-- Run AFTER deploying the "autopilot" function.
--
-- BEFORE running, replace the two placeholders below (keep the quotes):
--   YOUR-PROJECT-REF   → from your Supabase URL: https://YOUR-PROJECT-REF.supabase.co
--   YOUR-CRON-SECRET   → the same random text you saved as the CRON_SECRET function secret
--
-- The bot only sends first emails Mon–Sat, 9:30–18:30 India time, and only while
-- "Autopilot" is switched on in Bot knowledge.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobname) from cron.job where jobname = 'plinkmind-autopilot';

select cron.schedule(
  'plinkmind-autopilot',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://rtvlogllgmvruvtmilee.supabase.co/functions/v1/autopilot',
    headers := '{"Content-Type": "application/json", "x-cron-secret": "YFk0tRUDphvN47FPmeV5k1rOdzvqatnX5tTzKEWsiVI"}'::jsonb,
    body := '{"action": "run"}'::jsonb,
    timeout_milliseconds := 140000
  );
  $$
);
