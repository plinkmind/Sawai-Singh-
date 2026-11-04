-- PlinkMind Sales — daily check + Monday report (run AFTER 013 and after redeploying "notify")
--
-- BEFORE running, replace the placeholders below (keep the quotes):
--   YOUR-PROJECT-REF   → from your Supabase URL: https://YOUR-PROJECT-REF.supabase.co
--   YOUR-CRON-SECRET   → the same random text you saved as the CRON_SECRET function secret

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobname) from cron.job where jobname in ('plinkmind-daily', 'plinkmind-weekly');

-- every day at 9:15 am India time: leads waiting too long, next steps due, tenders closing soon, AI lead scores
select cron.schedule(
  'plinkmind-daily',
  '45 3 * * *',
  $$
  select net.http_post(
    url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/notify',
    headers := '{"Content-Type": "application/json", "x-cron-secret": "YOUR-CRON-SECRET"}'::jsonb,
    body := '{"action": "daily"}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);

-- every Monday at 9:00 am India time: weekly report email with a backup of all leads attached
select cron.schedule(
  'plinkmind-weekly',
  '30 3 * * 1',
  $$
  select net.http_post(
    url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/notify',
    headers := '{"Content-Type": "application/json", "x-cron-secret": "YOUR-CRON-SECRET"}'::jsonb,
    body := '{"action": "weekly"}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
