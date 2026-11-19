-- 030: the schedule that keeps the agents running, set up with ONE command and no secret in any file.
--
-- Replaces the old schedule files (006, 011, 014, 024), which needed the project address and the
-- CRON_SECRET pasted into them. Here the two values are stored in Supabase Vault (encrypted) and
-- the scheduled jobs read them each time they run.
--
-- After running this file once, in the Supabase SQL editor run (with your own values):
--
--   select plinkmind_schedule('https://YOUR-PROJECT-REF.supabase.co', 'YOUR-CRON-SECRET');
--
-- The second value is the text saved as the CRON_SECRET Edge Function secret (not an API key).
-- Run the same command again to change the secret; to stop everything: select plinkmind_unschedule();
-- To see that it works:                                                select * from plinkmind_schedule_status();
--
-- Jobs:  plinkmind-orchestrator  every 2 minutes  → plans and starts every agent's work, per organisation
--        plinkmind-daily         09:15 India time  → daily check: leads waiting, next steps due, tenders closing
--        plinkmind-weekly        Monday 09:00      → weekly report email with a backup of all leads
-- Safe to run more than once.

create or replace function plinkmind_schedule(p_project_url text, p_cron_secret text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  url text := rtrim(trim(p_project_url), '/');
  secret text := trim(p_cron_secret);
  id uuid;
  call text := $c$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'plinkmind_project_url') || '/functions/v1/%s',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret',
                   (select decrypted_secret from vault.decrypted_secrets where name = 'plinkmind_cron_secret')),
      body := '{"action": "%s"}'::jsonb,
      timeout_milliseconds := %s
    );
  $c$;
begin
  -- check the two values before changing anything
  if url !~ '^https://[a-z0-9]{15,30}\.supabase\.co$' then
    raise exception 'The first value must be your project address, like https://YOUR-PROJECT-REF.supabase.co, copied from Project Settings → API. Nothing was changed.';
  end if;
  if secret ~ '^(sb_publishable_|sb_secret_|eyJ)' then
    raise exception 'That is a Supabase API key, not the CRON_SECRET. Use the text saved as the CRON_SECRET Edge Function secret. Nothing was changed.';
  end if;
  if length(secret) < 24 or secret like 'YOUR-%' then
    raise exception 'The CRON_SECRET must be a random text of 32+ characters, saved first as the CRON_SECRET Edge Function secret. Nothing was changed.';
  end if;

  create extension if not exists pg_cron;
  create extension if not exists pg_net;

  -- the two values, encrypted in Vault (updated when they already exist)
  select s.id into id from vault.secrets s where s.name = 'plinkmind_project_url';
  if id is null then perform vault.create_secret(url, 'plinkmind_project_url', 'PlinkMind: project address for scheduled jobs');
  else perform vault.update_secret(id, url); end if;
  id := null;
  select s.id into id from vault.secrets s where s.name = 'plinkmind_cron_secret';
  if id is null then perform vault.create_secret(secret, 'plinkmind_cron_secret', 'PlinkMind: CRON_SECRET for scheduled jobs');
  else perform vault.update_secret(id, secret); end if;

  -- old jobs (from 006, 011, 014, 024: they carried the secret in their text) and this file's own
  perform cron.unschedule(jobname) from cron.job
   where jobname in ('plinkmind-orchestrator', 'plinkmind-finder', 'plinkmind-autopilot', 'plinkmind-reminders', 'plinkmind-daily', 'plinkmind-weekly');

  perform cron.schedule('plinkmind-orchestrator', '*/2 * * * *', format(call, 'orchestrator', 'tick', 60000));
  perform cron.schedule('plinkmind-daily', '45 3 * * *', format(call, 'notify', 'daily', 120000));
  perform cron.schedule('plinkmind-weekly', '30 3 * * 1', format(call, 'notify', 'weekly', 120000));

  return 'Scheduled: orchestrator every 2 minutes, daily check 09:15, weekly report Monday 09:00 (India time). '
      || 'Check in a few minutes with: select * from plinkmind_schedule_status();';
end $$;

create or replace function plinkmind_unschedule() returns text
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform cron.unschedule(jobname) from cron.job where jobname like 'plinkmind-%';
  return 'All PlinkMind schedules removed. The agents stop until plinkmind_schedule(...) is run again.';
end $$;

-- Each job and whether it is on, with the answer to the most recent scheduled call (200 = working;
-- 401 = the secret in Vault and the CRON_SECRET function secret differ; 404 = a function is not deployed).
create or replace function plinkmind_schedule_status()
returns table (job text, schedule text, active boolean, last_answer int, last_answer_at timestamptz, answer text)
language plpgsql security definer set search_path = public, extensions as $$
begin
  return query
    select j.jobname::text, j.schedule::text, j.active,
           r.status_code, r.created, left(coalesce(r.content, r.error_msg, ''), 160)
      from cron.job j
      left join lateral (
        select x.status_code, x.created, x.content, x.error_msg
          from net._http_response x
         order by x.created desc limit 1
      ) r on true
     where j.jobname like 'plinkmind-%'
     order by j.jobname;
end $$;

-- only the SQL editor (database owner) may use these; never the app's users
revoke all on function plinkmind_schedule(text, text) from public, anon, authenticated;
revoke all on function plinkmind_unschedule() from public, anon, authenticated;
revoke all on function plinkmind_schedule_status() from public, anon, authenticated;
