-- 035: smaller, more frequent Finder and Web Scout runs, and the AI buyer check before first emails.
--
-- Each run is one Edge Function request: on Supabase's Free plan that is 2 s of CPU for everything
-- in it. Hourly runs that read many pages could go over it and be stopped. Now each run reads a few
-- sources (or one organisation search, or a few websites) and they run more often:
-- Opportunity Finder every 20 minutes, Web Scout every 30 (was 60 for both). Safe to run more than once.

create or replace function agent_default_minutes(p_agent text) returns int language sql immutable as $$
  select case p_agent
    when 'orchestrator'       then 10080
    when 'web_scout'          then 30
    when 'opportunity_finder' then 20
    when 'lead_qualifier'     then 180
    when 'sales_rep'          then 15
    when 'meeting_scheduler'  then 5
    when 'sales_manager'      then 240
    when 'assistant'          then 30
    when 'health_monitor'     then 360
  end;
$$;

-- an interval still at the old standard of 60 minutes follows the new standard
update agents set every_minutes = null where kind in ('web_scout', 'opportunity_finder') and every_minutes = 60;

-- items and searches that stopped the worker before: give them a fresh, fair start with the new rules
update opportunities set enrich_attempts = least(enrich_attempts, 1) where contact_status = 'pending';

-- ───────────── Sales manager: email real buyers only ─────────────
-- Before a first email the AI judges whether the organisation is a real buyer (0-100). Below this, no email:
-- the opportunity goes to Waste with the reason (bot_stage 'not_buyer'), so the team can restore it.
alter table bot_settings add column if not exists autopilot_min_fit int not null default 40;
