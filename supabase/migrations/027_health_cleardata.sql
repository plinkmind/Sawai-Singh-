-- 027: Health Monitor agent, "Clear data" for admins, and the AI-led chatbot switch.
--
--   Health Monitor  checks the whole app every 6 hours (setup, schedule, agents, sources,
--                   chats, meetings, email) and fixes what is safe to fix by itself:
--                   stuck tasks, chats left waiting for a team member who never answered,
--                   a website read that hung, automatic searches that keep failing, and
--                   broken call hours or alert addresses. Everything else it reports.
--   clear_org_data  Settings → Clear data. Admins only; deletes this organisation's sales
--                   data (and optionally the setup). Cannot be undone.
--   bot_ai_first    the chatbot lets the AI model lead the conversation (when one is connected).
--
-- Run AFTER 026. Safe to run again. Then redeploy the chat, notify and orchestrator functions.

-- ───────────── the Health Monitor agent ─────────────
alter table agents drop constraint if exists agents_kind_check;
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
    when 'health_check'    then 'health_monitor'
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
    when 'health_check'    then 'Checking the app for problems'
    else p_kind
  end;
$$;

create or replace function agent_default_minutes(p_agent text) returns int language sql immutable as $$
  select case p_agent
    when 'orchestrator'       then 10080
    when 'web_scout'          then 60
    when 'opportunity_finder' then 60
    when 'lead_qualifier'     then 180
    when 'sales_rep'          then 15
    when 'meeting_scheduler'  then 5
    when 'sales_manager'      then 240
    when 'assistant'          then 30
    when 'health_monitor'     then 360   -- a check every 6 hours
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
    when 'health_monitor'     then 'health_check'
  end;
$$;

create or replace function ensure_agents(p_org uuid) returns void
language sql security definer set search_path = public as $$
  insert into agents (org_id, kind)
  select p_org, k from unnest(array['orchestrator', 'web_scout', 'opportunity_finder', 'lead_qualifier', 'sales_rep', 'meeting_scheduler', 'sales_manager', 'assistant', 'health_monitor']) k
  on conflict do nothing;
$$;
select ensure_agents(id) from organizations;

-- ───────────── the chatbot ─────────────
alter table bot_settings add column if not exists bot_ai_first boolean not null default true;

-- ───────────── Clear data (Settings → Clear data) ─────────────
-- Deletes this organisation's data. Admins only; p_confirm must be the word DELETE.
--   sales data (always):  leads, opportunities, conversations and messages, meetings, alerts,
--                         email log, outreach, organisation lists' results, agent logs and reports
--   setup (p_reset_setup): offerings, FAQs, events, sources and searches, website and profile
-- Always kept: the organisation, the team, settings and keys, and the "do not contact" list
-- (people who asked not to be contacted must stay protected).
create or replace function clear_org_data(p_confirm text, p_reset_setup boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  org uuid := current_org_id();
  t text;
  n int;
  total jsonb := '{}'::jsonb;
  sales text[] := array['agent_runs', 'agent_tasks', 'agent_activity', 'agent_reports', 'alerts', 'email_log', 'outreach_log',
                        'messages', 'calls', 'conversations', 'opportunities', 'prospects', 'leads', 'seen_items', 'page_views', 'weekly_reviews'];
  setup text[] := array['source_secrets', 'opportunity_sources', 'prospect_searches', 'faqs', 'events', 'offerings',
                        'website_pages', 'websites', 'business_profiles', 'ideal_customer_profiles'];
begin
  if org is null or not is_admin() then raise exception 'Only an admin can clear data.'; end if;
  if coalesce(trim(p_confirm), '') <> 'DELETE' then raise exception 'Type DELETE to confirm. Nothing was deleted.'; end if;
  -- stop the agents first, so nothing is written while deleting
  update organizations set agents_state = 'stopped', agents_state_at = now() where id = org;
  foreach t in array sales || case when p_reset_setup then setup else '{}'::text[] end loop
    if to_regclass('public.' || t) is not null then
      execute format('delete from %I where org_id = $1', t) using org;
      get diagnostics n = row_count;
      total := total || jsonb_build_object(t, n);
    end if;
  end loop;
  update agents set status = 'idle', current_task = null, current_source = null, waiting_for = null, leads_found = 0,
                    tasks_completed = 0, tasks_failed = 0, last_activity_at = null, last_error = null, last_error_at = null, updated_at = now()
   where org_id = org;
  update bot_settings set finder_last_run = null, brief_last_sent = null where org_id = org;
  if p_reset_setup then update bot_settings set setup_done = false where org_id = org; end if;
  return total;
end $$;
revoke all on function clear_org_data(text, boolean) from public, anon;
grant execute on function clear_org_data(text, boolean) to authenticated;
