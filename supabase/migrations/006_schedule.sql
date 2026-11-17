-- PlinkMind Sales — run the finder and call reminders automatically
-- Run LAST, after deploying the "finder" and "notify" functions.
--
-- BEFORE running, replace the two placeholders below (keep the quotes):
--   YOUR-PROJECT-REF   → from your Supabase URL: https://YOUR-PROJECT-REF.supabase.co
--   YOUR-CRON-SECRET   → the same random text you saved as the CRON_SECRET function secret
--
-- Needs the pg_cron and pg_net extensions (Supabase → Database → Extensions, or the lines below).

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- remove old copies if you run this file again
select cron.unschedule(jobname) from cron.job where jobname in ('plinkmind-finder', 'plinkmind-reminders');

-- look for new opportunities every 3 hours
select cron.schedule(
  'plinkmind-finder',
  '0 */3 * * *',
  $$
  select net.http_post(
    url := 'https://rtvlogllgmvruvtmilee.supabase.co/functions/v1/finder',
    headers := '{"Content-Type": "application/json", "x-cron-secret": "YFk0tRUDphvN47FPmeV5k1rOdzvqatnX5tTzKEWsiVI"}'::jsonb,
    body := '{"action": "run"}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);

-- check every 5 minutes for calls starting within 30 minutes, and send reminders
select cron.schedule(
  'plinkmind-reminders',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://rtvlogllgmvruvtmilee.supabase.co/functions/v1/notify',
    headers := '{"Content-Type": "application/json", "x-cron-secret": "YFk0tRUDphvN47FPmeV5k1rOdzvqatnX5tTzKEWsiVI"}'::jsonb,
    body := '{"action": "reminders"}'::jsonb
  );
  $$
);
