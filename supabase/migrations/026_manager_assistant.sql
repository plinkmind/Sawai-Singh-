-- 026: two more agents.
--
--   Sales Manager  reviews the whole pipeline a few times a day: what needs a person today
--                  (hot leads going cold, good tenders closing, meeting requests, unanswered
--                  conversations, agents or sources in trouble) and what the results teach
--                  (searches that only bring rejects are paused; the match threshold is advised).
--   Assistant      sends you one summary a day on WhatsApp (and email): opportunities found,
--                  leads, meetings booked, tomorrow's meetings and the Manager's top actions.
--
-- Run AFTER 025. Safe to run again. Then redeploy the notify and orchestrator functions.

-- ───────────── the two agents ─────────────
alter table agents drop constraint if exists agents_kind_check;
-- (also allows the agents added by later files, so running this file again never breaks them)
alter table agents add constraint agents_kind_check
  check (kind in ('orchestrator', 'web_scout', 'opportunity_finder', 'lead_qualifier', 'sales_rep', 'meeting_scheduler', 'sales_manager', 'assistant', 'health_monitor'));

create or replace function agent_for_task(p_kind text) returns text language sql immutable as $$
  select case p_kind
    when 'analyze_website' then 'orchestrator'
    when 'scout_companies' then 'web_scout'
    when 'scan_sources'    then 'opportunity_finder'
    when 'qualify_leads'   then 'lead_qualifier'
    when 'outreach'        then 'sales_rep'
    when 'reminders'       then 'meeting_scheduler'
    when 'manage'          then 'sales_manager'
    when 'daily_brief'     then 'assistant'
  end;
$$;

create or replace function task_label(p_kind text) returns text language sql immutable as $$
  select case p_kind
    when 'analyze_website' then 'Reading your website'
    when 'scout_companies' then 'Searching for organisations that fit your ideal customer'
    when 'scan_sources'    then 'Scanning sources for buying opportunities'
    when 'qualify_leads'   then 'Checking and scoring leads'
    when 'outreach'        then 'Emailing prospects and following up'
    when 'reminders'       then 'Checking meetings and reminders'
    when 'manage'          then 'Reviewing the pipeline and the other agents'
    when 'daily_brief'     then 'Preparing your daily summary'
    else p_kind
  end;
$$;

-- An agent with its own timing (set on the Agents page) keeps it.
create or replace function agent_default_minutes(p_agent text) returns int language sql immutable as $$
  select case p_agent
    when 'orchestrator'       then 10080
    when 'web_scout'          then 60
    when 'opportunity_finder' then 60
    when 'lead_qualifier'     then 180
    when 'sales_rep'          then 15
    when 'meeting_scheduler'  then 5
    when 'sales_manager'      then 240   -- a review every 4 hours
    when 'assistant'          then 30    -- looks every 30 minutes whether it is time for the daily summary
  end;
$$;

create or replace function agent_repeating_task(p_agent text) returns text language sql immutable as $$
  select case p_agent
    when 'orchestrator'       then 'analyze_website'
    when 'web_scout'          then 'scout_companies'
    when 'opportunity_finder' then 'scan_sources'
    when 'lead_qualifier'     then 'qualify_leads'
    when 'sales_rep'          then 'outreach'
    when 'meeting_scheduler'  then 'reminders'
    when 'sales_manager'      then 'manage'
    when 'assistant'          then 'daily_brief'
  end;
$$;

create or replace function ensure_agents(p_org uuid) returns void
language sql security definer set search_path = public as $$
  insert into agents (org_id, kind)
  select p_org, k from unnest(array['orchestrator', 'web_scout', 'opportunity_finder', 'lead_qualifier', 'sales_rep', 'meeting_scheduler', 'sales_manager', 'assistant']) k
  on conflict do nothing;
$$;
select ensure_agents(id) from organizations;

-- ───────────── what they write: the Manager's list and each day's summary ─────────────
create table if not exists agent_reports (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  agent      text not null,                      -- sales_manager | assistant
  title      text not null,
  body       text,                               -- the summary as it was sent
  items      jsonb not null default '[]'::jsonb, -- the Manager's list: [{ level, title, detail, link }]
  data       jsonb not null default '{}'::jsonb, -- the numbers behind it, and how it was delivered
  created_at timestamptz not null default now()
);
create index if not exists agent_reports_idx on agent_reports (org_id, agent, created_at desc);
alter table agent_reports enable row level security;
drop policy if exists "team read" on agent_reports;
create policy "team read" on agent_reports for select to authenticated using (org_id = (select current_org_id()));
do $$ begin
  begin revoke insert, update, delete on agent_reports from authenticated, anon; exception when others then null; end;
  begin alter publication supabase_realtime add table agent_reports; exception when others then null; end;
end $$;

-- ───────────── daily summary settings (Automation → Agents and activity) ─────────────
alter table bot_settings add column if not exists brief_on boolean not null default false;
alter table bot_settings add column if not exists brief_whatsapp_to text;                 -- your own number, with country code
alter table bot_settings add column if not exists brief_time text not null default '18:30'; -- India time, HH:MM
alter table bot_settings add column if not exists brief_template text;                    -- optional approved WhatsApp template (one {{1}} in the body)
alter table bot_settings add column if not exists brief_template_lang text not null default 'en';
alter table bot_settings add column if not exists brief_email boolean not null default true; -- also email it to the alert addresses
alter table bot_settings add column if not exists brief_last_sent date;                   -- India date of the last summary
alter table bot_settings drop constraint if exists bot_settings_brief_time_check;
alter table bot_settings add constraint bot_settings_brief_time_check check (brief_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

-- why the Manager paused a search (shown with the source)
alter table opportunity_sources add column if not exists manager_note text;
