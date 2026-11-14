-- PlinkMind Sales — advanced features (batch 1)
-- AI fit check, deadlines, AI lead temperature, next steps, won/lost reasons,
-- meeting links, email open tracking, source scoreboard.
-- Run AFTER 012: Supabase → SQL Editor → paste → Run

-- ───────────── Opportunities: AI check, deadline, email opened ─────────────
-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

alter table opportunities add column if not exists ai_fit text;            -- yes | maybe | no
alter table opportunities add column if not exists ai_reason text;         -- one line: why it fits (or not)
alter table opportunities add column if not exists ai_checked boolean not null default false;
alter table opportunities add column if not exists deadline timestamptz;   -- last date to apply / bid
alter table opportunities add column if not exists deadline_alerted boolean not null default false;
alter table opportunities add column if not exists opened_at timestamptz;  -- the bot's email was opened
alter table opportunities add column if not exists doc_read boolean not null default false; -- tender PDF was read
create index if not exists opportunities_deadline_idx on opportunities (deadline) where deadline is not null;

-- ───────────── Leads: AI temperature, next step, why won / lost ─────────────
alter table leads add column if not exists temperature text;               -- hot | warm | cold
alter table leads add column if not exists ai_note text;
alter table leads add column if not exists ai_scored_at timestamptz;
alter table leads add column if not exists next_step text;
alter table leads add column if not exists next_step_at timestamptz;
alter table leads add column if not exists next_step_alerted boolean not null default false;
alter table leads add column if not exists close_reason text;              -- why won / why lost
alter table leads add column if not exists stale_alerted_at timestamptz;

-- "Last updated" on a lead = real activity only. Automatic bookkeeping (AI temperature, reminder flags)
-- no longer counts, so leads nobody worked on still show up as "waiting for a follow-up".
create or replace function public.touch_leads_activity() returns trigger language plpgsql as $$
declare skip text[] := array['updated_at', 'temperature', 'ai_note', 'ai_scored_at', 'stale_alerted_at', 'next_step_alerted'];
begin
  if (to_jsonb(new) - skip) is distinct from (to_jsonb(old) - skip) then
    new.updated_at = now();
  end if;
  return new;
end $$;
drop trigger if exists leads_touch on leads;
create trigger leads_touch before update on leads for each row execute function public.touch_leads_activity();

-- ───────────── Calls: video meeting link ─────────────
alter table calls add column if not exists meet_url text;

-- ───────────── Email tracking (Brevo events) ─────────────
alter table email_log add column if not exists opened_at timestamptz;
alter table email_log add column if not exists clicked_at timestamptz;
alter table email_log add column if not exists bounced boolean not null default false;
create index if not exists email_log_provider_idx on email_log (provider_id);

-- ───────────── Settings ─────────────
alter table bot_settings add column if not exists ai_match boolean not null default true;          -- AI double-checks new matches
alter table bot_settings add column if not exists meeting_link_base text default 'https://meet.jit.si/';  -- empty = phone calls only
alter table bot_settings add column if not exists weekly_report boolean not null default true;
alter table bot_settings add column if not exists stale_days int not null default 5;
alter table bot_settings add column if not exists tracking_connected boolean not null default false;

-- ───────────── Source scoreboard: which sources bring leads that close ─────────────
create or replace function public.source_scoreboard(since timestamptz)
returns table (source text, found bigint, contacted bigint, leads bigint, won bigint, won_value numeric)
language sql stable security invoker as $$
  select coalesce(o.source_name, 'Other') as source,
         count(*) as found,
         count(*) filter (where o.status in ('contacted', 'waste') or o.sent_at is not null) as contacted,
         count(l.id) as leads,
         count(l.id) filter (where l.stage = 'won') as won,
         coalesce(sum(l.deal_value) filter (where l.stage = 'won'), 0) as won_value
  from opportunities o
  left join leads l on l.id = o.lead_id
  where o.created_at >= since and o.status <> 'deleted'
  group by 1
  order by leads desc, found desc
  limit 50;
$$;
grant execute on function public.source_scoreboard(timestamptz) to authenticated;
