-- 020: team roles and lead assignment.
--
--   • Admin  — everything, including Setup pages, the Team page and deleting leads.
--   • Rep    — prospecting and selling (Opportunities, Inbox, Calls, Leads…);
--              can read but not change Offerings, Events, Bot knowledge and Sources.
--   • Turned off members can't see anything.
--
-- Everyone who already has a login becomes an ADMIN, so nobody loses access.
-- New logins (Supabase → Authentication → Add user, or Invite on the Team page)
-- start as reps. Safe to run again.

-- ───────────── team members ─────────────
-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

create table if not exists team_members (
  user_id          uuid primary key references auth.users(id) on delete cascade,
  email            text not null unique,
  name             text,
  role             text not null default 'rep' check (role in ('admin', 'rep')),
  active           boolean not null default true,
  auto_assign      boolean not null default true,   -- gets new leads in the rotation
  last_assigned_at timestamptz,
  created_at       timestamptz not null default now()
);

-- everyone who exists today → admin
insert into team_members (user_id, email, role)
select id, lower(email), 'admin' from auth.users where email is not null
on conflict (user_id) do nothing;

-- every new login → rep
create or replace function handle_new_team_member()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.email is not null then
    insert into public.team_members (user_id, email, role)
    values (new.id, lower(new.email), 'rep')
    on conflict (user_id) do nothing;
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_created_team on auth.users;
create trigger on_auth_user_created_team
  after insert on auth.users
  for each row execute function handle_new_team_member();

-- ───────────── who am I ─────────────
-- security definer so the checks work inside RLS policies without recursion
create or replace function is_team() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from team_members where user_id = auth.uid() and active);
$$;

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from team_members where user_id = auth.uid() and active and role = 'admin');
$$;

grant execute on function is_team() to authenticated;
grant execute on function is_admin() to authenticated;

-- ───────────── policies ─────────────
alter table team_members enable row level security;
drop policy if exists "team read" on team_members;
drop policy if exists "admin write" on team_members;
create policy "team read" on team_members for select to authenticated using (is_team());
create policy "admin write" on team_members for all to authenticated using (is_admin()) with check (is_admin());

-- Selling tables: every active member can read and write.
do $$
declare t text;
begin
  foreach t in array array[
    'conversations','messages','opportunities','email_log','do_not_contact','calls','alerts',
    'prospects','outreach_log','weekly_reviews','seen_items','prospect_searches'
  ] loop
    if to_regclass(t) is null then continue; end if;
    execute format('drop policy if exists "team access" on %I', t);
    execute format('create policy "team access" on %I for all to authenticated using (is_team()) with check (is_team())', t);
  end loop;
end $$;

-- Setup tables: members read, admins change.
do $$
declare t text;
begin
  foreach t in array array['offerings','events','faqs','bot_settings','opportunity_sources'] loop
    if to_regclass(t) is null then continue; end if;
    execute format('drop policy if exists "team access" on %I', t);
    execute format('drop policy if exists "team read" on %I', t);
    execute format('drop policy if exists "admin write" on %I', t);
    execute format('create policy "team read" on %I for select to authenticated using (is_team())', t);
    execute format('create policy "admin write" on %I for all to authenticated using (is_admin()) with check (is_admin())', t);
  end loop;
end $$;

-- page views: read only (the chat function writes them)
do $$
begin
  if to_regclass('page_views') is not null then
    drop policy if exists "team read" on page_views;
    create policy "team read" on page_views for select to authenticated using (is_team());
  end if;
end $$;

-- Leads: members read, add and update; only admins delete.
drop policy if exists "team access" on leads;
drop policy if exists "team read" on leads;
drop policy if exists "team insert" on leads;
drop policy if exists "team update" on leads;
drop policy if exists "admin delete" on leads;
create policy "team read"    on leads for select to authenticated using (is_team());
create policy "team insert"  on leads for insert to authenticated with check (is_team());
create policy "team update"  on leads for update to authenticated using (is_team()) with check (is_team());
create policy "admin delete" on leads for delete to authenticated using (is_admin());

-- ───────────── lead assignment ─────────────
alter table bot_settings add column if not exists auto_assign_leads boolean not null default false;
alter table leads add column if not exists assigned_at timestamptz;

-- Round robin: a new lead with nobody assigned goes to the active member who
-- has waited longest. Only when "Share new leads automatically" is on.
create or replace function assign_new_lead()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  pick team_members%rowtype;
begin
  if new.assigned_to is not null and new.assigned_to <> '' then
    new.assigned_at := coalesce(new.assigned_at, now());
    return new;
  end if;
  if not coalesce((select auto_assign_leads from bot_settings where id = 1), false) then
    return new;
  end if;
  -- one at a time, so two leads arriving together don't go to the same person
  perform pg_advisory_xact_lock(hashtext('assign_new_lead'));
  select * into pick from team_members
   where active and auto_assign
   order by last_assigned_at nulls first, created_at
   limit 1;
  if found then
    new.assigned_to := pick.email;
    new.assigned_at := now();
    update team_members set last_assigned_at = now() where user_id = pick.user_id;
    insert into alerts (kind, title, body, link)
    values ('lead_assigned', 'New lead for ' || coalesce(pick.name, pick.email),
            coalesce(new.name, 'A visitor') || coalesce(' · ' || new.organization, ''), '/leads');
  end if;
  return new;
end $$;

drop trigger if exists leads_assign_new on leads;
create trigger leads_assign_new before insert on leads
  for each row execute function assign_new_lead();

-- keep assigned_at right when someone reassigns by hand
create or replace function stamp_lead_assignment()
returns trigger language plpgsql as $$
begin
  if new.assigned_to is distinct from old.assigned_to then
    new.assigned_at := case when coalesce(new.assigned_to, '') = '' then null else now() end;
  end if;
  return new;
end $$;

drop trigger if exists leads_stamp_assignment on leads;
create trigger leads_stamp_assignment before update on leads
  for each row execute function stamp_lead_assignment();

-- Leads per person, for the Team page
create or replace function team_load()
returns table (email text, open_leads bigint, hot_leads bigint, won_30d bigint, won_value_30d numeric)
language sql stable security invoker as $$
  select lower(l.assigned_to),
         count(*) filter (where l.stage not in ('won', 'lost')),
         count(*) filter (where l.stage not in ('won', 'lost') and l.temperature = 'hot'),
         count(*) filter (where l.stage = 'won' and l.updated_at > now() - interval '30 days'),
         coalesce(sum(l.deal_value) filter (where l.stage = 'won' and l.updated_at > now() - interval '30 days'), 0)
    from leads l
   where coalesce(l.assigned_to, '') <> ''
   group by lower(l.assigned_to);
$$;
grant execute on function team_load() to authenticated;

-- live updates on the Team page
do $$
begin
  begin alter publication supabase_realtime add table team_members; exception when others then null; end;
end $$;
