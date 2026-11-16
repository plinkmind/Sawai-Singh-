-- 025: discovery that finds buyers, not just organisations.
--
--   • target market   where the business sells: local / one country / worldwide.
--                     Suggested from the website. Searches no longer need a city.
--   • contact status  opportunities are saved first; their contact is looked up
--                     afterwards (found / pending / not_found).
--   • intent          what kind of buying signal it is: tender / rfp / request.
--   • web searches    a new automatic source kind (uses the optional Serper key).
--   • faster agents   Opportunity Finder and Web Scout run every hour (was 3 hours);
--                     searches that keep finding nothing are checked less often.
--
-- Run AFTER 023. Safe to run again. Then redeploy the finder and orchestrator functions.

-- ───────────── where the business sells ─────────────
alter table bot_settings add column if not exists target_market text;      -- local | country | worldwide (empty = worked out from the cities)
alter table bot_settings add column if not exists target_country text;     -- e.g. India (empty = India)
alter table bot_settings drop constraint if exists bot_settings_target_market_check;
alter table bot_settings add constraint bot_settings_target_market_check
  check (target_market is null or target_market in ('local', 'country', 'worldwide'));

-- ───────────── save first, find the contact second ─────────────
alter table opportunities add column if not exists contact_status text;    -- found | pending | not_found
alter table opportunities add column if not exists enrich_attempts int not null default 0;
alter table opportunities add column if not exists enriched_at timestamptz;
alter table opportunities add column if not exists intent text;            -- tender | rfp | request
alter table opportunities drop constraint if exists opportunities_contact_status_check;
alter table opportunities add constraint opportunities_contact_status_check
  check (contact_status is null or contact_status in ('found', 'pending', 'not_found'));

-- what is already there: with a contact = found; a tender or request without one = look it up
update opportunities set contact_status = 'found'
 where contact_status is null and (contact_email is not null or contact_phone is not null);
update opportunities set contact_status = 'pending'
 where contact_status is null and kind = 'requirement' and status = 'new';

create index if not exists opportunities_enrich_idx on opportunities (org_id, match_score desc)
  where contact_status = 'pending' and status = 'new';

-- the Autopilot had set these aside for having no email; once a contact is found it may write to them
-- (the finder clears bot_stage itself when it finds one, nothing to change here)

-- ───────────── sources ─────────────
alter table opportunity_sources add column if not exists empty_runs int not null default 0;  -- checks in a row that found nothing new
alter table opportunity_sources drop constraint if exists opportunity_sources_kind_check;
alter table opportunity_sources add constraint opportunity_sources_kind_check
  check (kind in ('rss', 'freelancer', 'webpage', 'api', 'websearch'));

-- ───────────── faster agents ─────────────
-- An agent with its own timing (set on the AI agents page) keeps it.
create or replace function agent_default_minutes(p_agent text) returns int language sql immutable as $$
  select case p_agent
    when 'orchestrator'       then 10080   -- re-read the website weekly
    when 'web_scout'          then 60
    when 'opportunity_finder' then 60
    when 'lead_qualifier'     then 180
    when 'sales_rep'          then 15
    when 'meeting_scheduler'  then 5
  end;
$$;

comment on column bot_settings.require_contact is
  'Organisation lists only (Find clients, imports): skip organisations with no email or phone. Tenders and requests are always saved; their contact is looked up afterwards.';
