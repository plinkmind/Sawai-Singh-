-- Run AFTER 019, 020 and 021 (Supabase → SQL Editor → paste → Run).
-- It changes nothing except one test row in rate_hits (deleted automatically within a day).
-- Every row should say ok = true.

with checks as (
  select 'team_members table exists' as check_name,
         to_regclass('public.team_members') is not null as ok, '' as detail
  union all
  select 'every login has a team row',
         not exists (select 1 from auth.users u left join team_members t on t.user_id = u.id where t.user_id is null and u.email is not null),
         coalesce((select string_agg(u.email, ', ') from auth.users u left join team_members t on t.user_id = u.id where t.user_id is null), '')
  union all
  select 'at least one active admin',
         exists (select 1 from team_members where role = 'admin' and active),
         (select count(*)::text || ' admins' from team_members where role = 'admin' and active)
  union all
  select 'functions exist',
         (select count(*) from pg_proc where proname in ('is_team', 'is_admin', 'assign_new_lead', 'stamp_lead_assignment', 'team_load', 'email_performance', 'rate_hit', 'handle_new_team_member')) = 8,
         (select string_agg(proname, ', ') from pg_proc where proname in ('is_team', 'is_admin', 'assign_new_lead', 'stamp_lead_assignment', 'team_load', 'email_performance', 'rate_hit', 'handle_new_team_member'))
  union all
  select 'lead triggers exist',
         (select count(*) from pg_trigger where tgname in ('leads_assign_new', 'leads_stamp_assignment')) = 2, ''
  union all
  select 'new-login trigger exists',
         exists (select 1 from pg_trigger where tgname = 'on_auth_user_created_team'), ''
  union all
  -- If an older migration (001, 003, 004, 005, 008, 016) was run again after 020,
  -- it puts back "anyone signed in can do anything". Fix: run 020 again.
  select 'no wide-open policies left',
         not exists (select 1 from pg_policies where schemaname = 'public' and roles @> array['authenticated']::name[] and qual = 'true'),
         coalesce((select string_agg(tablename || '.' || policyname, ', ') from pg_policies where schemaname = 'public' and roles @> array['authenticated']::name[] and qual = 'true'), '')
  union all
  select 'email_log.step column exists',
         exists (select 1 from information_schema.columns where table_name = 'email_log' and column_name = 'step'), ''
  union all
  select 'email report runs',
         email_performance(now() - interval '30 days') is not null,
         (email_performance(now() - interval '30 days') -> 'totals')::text
  union all
  select 'rate limit works',
         rate_hit('verify:' || gen_random_uuid()::text, 1, 60), ''
)
select * from checks;

-- Who is who (change roles on the Team page, or here):
select email, name, role, active, auto_assign from team_members order by role, email;
