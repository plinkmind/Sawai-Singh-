-- 031: the bot talks to the client through the owner's Gmail.
--
--   • bot_settings: Gmail connection, the person who signs the emails, logo, safer defaults
--   • conversations: the Gmail thread each email conversation lives in
--   • owner_questions: what the bot asked the owner privately, and the answer
--   • lead_events: the timeline shown on each lead
--   • schedule: autopilot reads new Gmail replies every 3 minutes (job plinkmind-replies)
--
-- Run AFTER 030. Safe to run again.

-- ───────────── settings ─────────────
alter table bot_settings add column if not exists email_via text not null default 'brevo';
alter table bot_settings drop constraint if exists bot_settings_email_via_check;
alter table bot_settings add constraint bot_settings_email_via_check check (email_via in ('brevo', 'gmail'));
alter table bot_settings add column if not exists gmail_address text;
alter table bot_settings add column if not exists gmail_history_id text;
alter table bot_settings add column if not exists gmail_error text;
alter table bot_settings add column if not exists gmail_checked_at timestamptz;
alter table bot_settings add column if not exists signer_name text;
alter table bot_settings add column if not exists signer_title text;
alter table bot_settings add column if not exists logo_url text;
alter table bot_settings add column if not exists later_days int not null default 30;

-- safer defaults: 3 follow-ups (days 3, 7, 14), 20 new emails a day
alter table bot_settings alter column max_followups set default 3;
alter table bot_settings alter column followup_days set default 3;
alter table bot_settings alter column autopilot_daily_limit set default 20;
update bot_settings set max_followups = 3 where max_followups < 3;
update bot_settings set followup_days = 3 where followup_days < 3;
update bot_settings set autopilot_daily_limit = 20 where autopilot_daily_limit < 20;

-- ───────────── conversations ─────────────
alter table conversations add column if not exists gmail_thread_id text;
alter table conversations add column if not exists last_gmail_msg_id text;
create index if not exists conversations_gmail_thread_idx on conversations (org_id, gmail_thread_id) where gmail_thread_id is not null;

-- a Gmail message is processed once per conversation
alter table messages add column if not exists external_id text;
create unique index if not exists messages_external_once on messages (conversation_id, external_id) where external_id is not null;

-- ───────────── owner questions ─────────────
create table if not exists owner_questions (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null default default_org_id() references organizations(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  lead_id         uuid references leads(id) on delete set null,
  question        text not null,
  answer          text,
  status          text not null default 'open' check (status in ('open', 'answered', 'expired')),
  reminded_at     timestamptz,
  created_at      timestamptz not null default now(),
  answered_at     timestamptz,
  answered_by     text
);
create index if not exists owner_questions_open_idx on owner_questions (org_id, status, created_at);
create index if not exists owner_questions_conv_idx on owner_questions (conversation_id);

-- ───────────── lead timeline ─────────────
create table if not exists lead_events (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null default default_org_id() references organizations(id) on delete cascade,
  lead_id    uuid references leads(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete cascade,
  opportunity_id  uuid references opportunities(id) on delete cascade,
  kind       text not null,   -- emailed | followup | replied | understood | asked_owner | owner_answered | booked | later | lost | lead
  text       text not null,
  meta       jsonb,
  created_at timestamptz not null default now()
);
create index if not exists lead_events_lead_idx on lead_events (lead_id, created_at);
create index if not exists lead_events_conv_idx on lead_events (conversation_id, created_at);

do $$
declare t text;
begin
  foreach t in array array['owner_questions', 'lead_events'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "team access" on %I', t);
    execute format('create policy "team access" on %I for all to authenticated using (org_id = (select current_org_id())) with check (org_id = (select current_org_id()))', t);
  end loop;
  begin alter publication supabase_realtime add table owner_questions; exception when others then null; end;
end $$;

-- ───────────── schedule: read Gmail replies every 3 minutes ─────────────
-- plinkmind_schedule(...) from 030, with one more job. Running it again is still the way to (re)schedule.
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

  select s.id into id from vault.secrets s where s.name = 'plinkmind_project_url';
  if id is null then perform vault.create_secret(url, 'plinkmind_project_url', 'PlinkMind: project address for scheduled jobs');
  else perform vault.update_secret(id, url); end if;
  id := null;
  select s.id into id from vault.secrets s where s.name = 'plinkmind_cron_secret';
  if id is null then perform vault.create_secret(secret, 'plinkmind_cron_secret', 'PlinkMind: CRON_SECRET for scheduled jobs');
  else perform vault.update_secret(id, secret); end if;

  perform cron.unschedule(jobname) from cron.job
   where jobname in ('plinkmind-orchestrator', 'plinkmind-finder', 'plinkmind-autopilot', 'plinkmind-reminders',
                     'plinkmind-daily', 'plinkmind-weekly', 'plinkmind-replies');

  perform cron.schedule('plinkmind-orchestrator', '*/2 * * * *', format(call, 'orchestrator', 'tick', 60000));
  perform cron.schedule('plinkmind-replies', '*/3 * * * *', format(call, 'autopilot', 'check_replies', 120000));
  perform cron.schedule('plinkmind-daily', '45 3 * * *', format(call, 'notify', 'daily', 120000));
  perform cron.schedule('plinkmind-weekly', '30 3 * * 1', format(call, 'notify', 'weekly', 120000));

  return 'Scheduled: orchestrator every 2 minutes, Gmail replies every 3 minutes, daily check 09:15, weekly report Monday 09:00 (India time). '
      || 'Check in a few minutes with: select * from plinkmind_schedule_status();';
end $$;
revoke all on function plinkmind_schedule(text, text) from public, anon, authenticated;

-- an installation that is already scheduled gets the new job now (no need to run plinkmind_schedule again)
do $$
begin
  if to_regclass('cron.job') is not null
     and exists (select 1 from cron.job where jobname = 'plinkmind-orchestrator')
     and exists (select 1 from vault.decrypted_secrets where name = 'plinkmind_cron_secret') then
    perform cron.schedule('plinkmind-replies', '*/3 * * * *', $j$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'plinkmind_project_url') || '/functions/v1/autopilot',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret',
                     (select decrypted_secret from vault.decrypted_secrets where name = 'plinkmind_cron_secret')),
        body := '{"action": "check_replies"}'::jsonb,
        timeout_milliseconds := 120000
      );
    $j$);
  end if;
exception when others then
  raise notice 'Could not add the Gmail replies job automatically (%). Run select plinkmind_schedule(...) again.', sqlerrm;
end $$;
