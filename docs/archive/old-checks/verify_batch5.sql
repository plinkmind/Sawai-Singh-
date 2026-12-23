-- Run AFTER 022 and 023 (Supabase → SQL Editor → paste → Run). It changes nothing.
-- Every row should say ok = true. If one doesn't, "detail" says what is wrong.

with tenant_tables as (
  select unnest(array[
    'offerings','events','faqs','bot_settings','leads','conversations','messages','prospects','outreach_log',
    'page_views','weekly_reviews','opportunity_sources','opportunities','email_log','do_not_contact','calls','alerts',
    'seen_items','source_secrets','app_secrets','prospect_searches',
    'agents','agent_tasks','agent_runs','agent_activity','websites','website_pages','business_profiles','ideal_customer_profiles'
  ]) as t
),
checks as (
  select 'exactly one first organisation' as check_name,
         (select count(*) from organizations where is_default) = 1 as ok,
         (select string_agg(name, ', ') from organizations where is_default) as detail
  union all
  select 'every table has its organisation column, filled in',
         not exists (select 1 from tenant_tables tt where not exists (
           select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = tt.t and c.column_name = 'org_id' and c.is_nullable = 'NO')),
         coalesce((select string_agg(tt.t, ', ') from tenant_tables tt where not exists (
           select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = tt.t and c.column_name = 'org_id' and c.is_nullable = 'NO')), '')
  union all
  select 'every login belongs to an organisation',
         not exists (select 1 from auth.users u left join team_members m on m.user_id = u.id where u.email is not null and m.org_id is null),
         coalesce((select string_agg(u.email, ', ') from auth.users u left join team_members m on m.user_id = u.id where u.email is not null and m.org_id is null), '')
  union all
  select 'every organisation has an active admin',
         not exists (select 1 from organizations o where not exists (select 1 from team_members m where m.org_id = o.id and m.role = 'admin' and m.active)),
         coalesce((select string_agg(o.name, ', ') from organizations o where not exists (select 1 from team_members m where m.org_id = o.id and m.role = 'admin' and m.active)), '')
  union all
  select 'every organisation has its settings row and six agents',
         not exists (select 1 from organizations o where not exists (select 1 from bot_settings s where s.org_id = o.id) or (select count(*) from agents a where a.org_id = o.id) <> 6),
         coalesce((select string_agg(o.name, ', ') from organizations o where not exists (select 1 from bot_settings s where s.org_id = o.id) or (select count(*) from agents a where a.org_id = o.id) <> 6), '')
  union all
  select 'row level security is on for every table',
         not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
         coalesce((select string_agg(c.relname, ', ') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity), '')
  union all
  select 'no rule is open to every signed-in user',
         not exists (select 1 from pg_policies where schemaname = 'public' and (qual = 'true' or with_check = 'true')),
         coalesce((select string_agg(tablename || '.' || policyname, ', ') from pg_policies where schemaname = 'public' and (qual = 'true' or with_check = 'true')), '')
  union all
  select 'every organisation table''s rules name the organisation',
         not exists (select 1 from pg_policies p join tenant_tables tt on tt.t = p.tablename where p.schemaname = 'public' and coalesce(p.qual, p.with_check) not like '%current_org_id()%'),
         coalesce((select string_agg(p.tablename || '.' || p.policyname, ', ') from pg_policies p join tenant_tables tt on tt.t = p.tablename where p.schemaname = 'public' and coalesce(p.qual, p.with_check) not like '%current_org_id()%'), '')
  union all
  select 'queue functions are closed to signed-in users',
         not has_function_privilege('authenticated', 'claim_agent_tasks(int, text, uuid)', 'execute')
         and not has_function_privilege('authenticated', 'finish_agent_task(uuid, boolean, jsonb, text, boolean)', 'execute')
         and not has_function_privilege('anon', 'enqueue_agent_task(uuid, text, jsonb, text, timestamptz, int, boolean, text)', 'execute'), ''
  union all
  select 'no task has been stuck for over 30 minutes',
         not exists (select 1 from agent_tasks where status = 'running' and locked_at < now() - interval '30 minutes'),
         (select count(*)::text || ' stuck (is the orchestrator schedule, 024, running?)' from agent_tasks where status = 'running' and locked_at < now() - interval '30 minutes')
)
select * from checks;

-- Organisations and what their agents are doing:
select o.name, o.is_default, o.agents_state,
       (select count(*) from team_members m where m.org_id = o.id) as members,
       (select count(*) from agent_tasks t where t.org_id = o.id and t.status = 'done') as tasks_done,
       (select max(created_at) from agent_activity a where a.org_id = o.id) as last_activity
  from organizations o order by o.created_at;

-- Is the schedule there? (one row "plinkmind-orchestrator" after 024)
-- select jobname, schedule, active from cron.job order by jobname;
