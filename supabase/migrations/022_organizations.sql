-- 022: many customers in one app (organisations).
--
-- Until now the app served one company: one settings row, and every signed-in
-- user saw everything. From here on every row belongs to an ORGANISATION and a
-- signed-in user only ever sees rows of their own organisation.
--
--   • Everything you have today moves into your first organisation, named after
--     the company name in Bot knowledge. Nothing is deleted or changed otherwise.
--   • Everyone who has a login today stays in that organisation with the same role.
--   • A new person who registers (no invitation) gets their OWN new organisation
--     and is its Admin. A person invited on the Team page joins the inviter's
--     organisation.
--
-- Run AFTER 001–021. Safe to run again.
-- IMPORTANT: redeploy all the edge functions right after running this file
-- (UPDATE-BATCH5.md, step 2). The old functions don't know about organisations.

create extension if not exists pgcrypto;

-- ───────────── organisations ─────────────
create table if not exists organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  -- goes in the website widget's address, so a visitor's chat reaches the right organisation
  public_key  text not null unique default encode(gen_random_bytes(12), 'hex'),
  -- the organisation that existed before this update: widgets and webhooks set up
  -- before organisations existed (no key in their address) belong to it
  is_default  boolean not null default false,
  created_by  uuid,
  created_at  timestamptz not null default now()
);
create unique index if not exists organizations_one_default on organizations ((true)) where is_default;

-- the first organisation = everything that exists today
insert into organizations (name, is_default)
select coalesce((select nullif(trim(company_name), '') from bot_settings limit 1), 'My company'), true
where not exists (select 1 from organizations);

-- people invited on the Team page, waiting to register
create table if not exists org_invites (
  email      text primary key,
  org_id     uuid not null references organizations(id) on delete cascade,
  role       text not null default 'rep' check (role in ('admin', 'rep')),
  name       text,
  invited_by text,
  created_at timestamptz not null default now()
);

-- ───────────── members belong to one organisation ─────────────
alter table team_members add column if not exists org_id uuid references organizations(id) on delete cascade;
update team_members set org_id = (select id from organizations where is_default) where org_id is null;
alter table team_members alter column org_id set not null;
create index if not exists team_members_org_idx on team_members (org_id);

-- The signed-in user's organisation (null when signed out or turned off).
-- security definer so it works inside row level security without recursion.
create or replace function current_org_id() returns uuid
language sql stable security definer set search_path = public as $$
  select org_id from team_members where user_id = auth.uid() and active;
$$;

-- While there is only ONE organisation, rows saved without a signed-in user
-- (by a not-yet-redeployed edge function) still land in it, so a live install keeps
-- working in the minutes between running this file and redeploying the functions.
-- As soon as a second organisation exists this returns null, and a row saved
-- without an organisation is refused instead of landing in the wrong place.
create or replace function sole_org_id() returns uuid
language sql stable security definer set search_path = public as $$
  select case when (select count(*) from organizations) = 1 then (select id from organizations) end;
$$;

create or replace function default_org_id() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(current_org_id(), sole_org_id());
$$;

create or replace function is_team() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from team_members where user_id = auth.uid() and active);
$$;

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from team_members where user_id = auth.uid() and active and role = 'admin');
$$;

grant execute on function current_org_id() to authenticated;
grant execute on function default_org_id() to authenticated, anon, service_role;
grant execute on function sole_org_id() to authenticated, anon, service_role;

-- ───────────── every table gets its organisation ─────────────
do $$
declare
  t text;
  first_org uuid := (select id from organizations where is_default);
begin
  foreach t in array array[
    'offerings','events','faqs','bot_settings','leads','conversations','messages',
    'prospects','outreach_log','page_views','weekly_reviews',
    'opportunity_sources','opportunities','email_log','do_not_contact','calls','alerts',
    'seen_items','source_secrets','app_secrets','prospect_searches'
  ] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table %I add column if not exists org_id uuid references organizations(id) on delete cascade', t);
    execute format('update %I set org_id = $1 where org_id is null', t) using first_org;
    execute format('alter table %I alter column org_id set not null', t);
    execute format('alter table %I alter column org_id set default default_org_id()', t);
    execute format('create index if not exists %I on %I (org_id)', t || '_org_idx', t);
  end loop;
end $$;

-- ───────────── "one per app" becomes "one per organisation" ─────────────
-- settings: one row per organisation (the old id column stays, always 1, so nothing else has to change)
do $$
begin
  if not exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                  where i.indrelid = 'bot_settings'::regclass and i.indisprimary and a.attname = 'org_id') then
    alter table bot_settings drop constraint if exists bot_settings_pkey;
    alter table bot_settings add constraint bot_settings_pkey primary key (org_id);
  end if;

  if not exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                  where i.indrelid = 'do_not_contact'::regclass and i.indisprimary and a.attname = 'org_id') then
    alter table do_not_contact drop constraint if exists do_not_contact_pkey;
    alter table do_not_contact add constraint do_not_contact_pkey primary key (org_id, email);
  end if;

  if not exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                  where i.indrelid = 'app_secrets'::regclass and i.indisprimary and a.attname = 'org_id') then
    alter table app_secrets drop constraint if exists app_secrets_pkey;
    alter table app_secrets add constraint app_secrets_pkey primary key (org_id, name);
  end if;

  if not exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                  where i.indrelid = 'seen_items'::regclass and i.indisprimary and a.attname = 'org_id') then
    alter table seen_items drop constraint if exists seen_items_pkey;
    alter table seen_items add constraint seen_items_pkey primary key (org_id, key);
  end if;

  if not exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                  where i.indrelid = 'weekly_reviews'::regclass and i.indisprimary and a.attname = 'org_id') then
    alter table weekly_reviews drop constraint if exists weekly_reviews_pkey;
    alter table weekly_reviews add constraint weekly_reviews_pkey primary key (org_id, week_start);
  end if;
end $$;

-- the same opportunity / automatic source may exist once per organisation
drop index if exists opportunities_dedupe_key;
create unique index if not exists opportunities_org_dedupe_key on opportunities (org_id, dedupe_key);
drop index if exists opportunity_sources_auto_key;
create unique index if not exists opportunity_sources_org_auto_key on opportunity_sources (org_id, auto_key);

-- new organisations start with neutral settings (the old defaults were PlinkMind's own)
alter table bot_settings alter column company_name set default 'My company';
alter table bot_settings alter column about drop default;
alter table bot_settings alter column greeting set default 'Hi! 👋 How can I help you today?';
alter table bot_settings alter column website drop default;
alter table bot_settings alter column website_url drop default;
alter table bot_settings alter column sender_name drop default;
alter table bot_settings alter column bot_signature set default 'Sales Assistant';

-- ───────────── a new login: join by invitation, or start a new organisation ─────────────
create or replace function handle_new_team_member()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  inv  org_invites%rowtype;
  org  uuid;
  nm   text;
begin
  if new.email is null then return new; end if;
  if exists (select 1 from team_members where user_id = new.id) then return new; end if;

  -- An invitation only counts for a few minutes: the Team page creates the login
  -- straight after saving it. So nobody can "reserve" someone else's email address
  -- and pull that person into their organisation when they register later.
  select * into inv from org_invites where email = lower(new.email) and created_at > now() - interval '15 minutes';
  if found then
    insert into team_members (user_id, email, role, name, org_id)
    values (new.id, lower(new.email), inv.role, inv.name, inv.org_id)
    on conflict (user_id) do nothing;
    delete from org_invites where email = lower(new.email);
    return new;
  end if;

  -- no invitation: this person is a new customer
  nm := left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'company'), ''), initcap(split_part(split_part(lower(new.email), '@', 2), '.', 1)), 'My company'), 80);
  insert into organizations (name, created_by) values (nm, new.id) returning id into org;
  insert into team_members (user_id, email, role, org_id) values (new.id, lower(new.email), 'admin', org)
  on conflict (user_id) do nothing;
  insert into bot_settings (org_id, company_name, sender_name, bot_signature)
  values (org, nm, nm, nm || ' Sales Assistant')
  on conflict (org_id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created_team on auth.users;
create trigger on_auth_user_created_team
  after insert on auth.users
  for each row execute function handle_new_team_member();

-- ───────────── security: only your own organisation's rows ─────────────
alter table organizations enable row level security;
alter table org_invites   enable row level security;

drop policy if exists "own organisation" on organizations;
drop policy if exists "admin rename" on organizations;
create policy "own organisation" on organizations for select to authenticated using (id = (select current_org_id()));
create policy "admin rename" on organizations for update to authenticated
  using (id = (select current_org_id()) and is_admin()) with check (id = (select current_org_id()) and is_admin());
-- members may only change the name; never the key or the default flag
revoke insert, update, delete on organizations from authenticated, anon;
grant update (name) on organizations to authenticated;

-- invitations are written only by the "notify" function (Team page → Invite); nobody reads them directly
drop policy if exists "admin invites" on org_invites;
do $$
begin
  begin revoke all on org_invites from anon; exception when others then null; end;
  begin revoke all on org_invites from authenticated; exception when others then null; end;
end $$;

drop policy if exists "team read" on team_members;
drop policy if exists "admin write" on team_members;
create policy "team read" on team_members for select to authenticated using (org_id = (select current_org_id()));
create policy "admin write" on team_members for all to authenticated
  using (org_id = (select current_org_id()) and is_admin()) with check (org_id = (select current_org_id()) and is_admin());

-- Selling tables: every active member of the organisation can read and write.
do $$
declare t text;
begin
  foreach t in array array[
    'conversations','messages','opportunities','email_log','do_not_contact','calls','alerts',
    'prospects','outreach_log','weekly_reviews','seen_items','prospect_searches'
  ] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "team access" on %I', t);
    execute format('create policy "team access" on %I for all to authenticated using (org_id = (select current_org_id())) with check (org_id = (select current_org_id()))', t);
  end loop;
end $$;

-- Setup tables: members read, admins change.
do $$
declare t text;
begin
  foreach t in array array['offerings','events','faqs','bot_settings','opportunity_sources'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "team access" on %I', t);
    execute format('drop policy if exists "team read" on %I', t);
    execute format('drop policy if exists "admin write" on %I', t);
    execute format('create policy "team read" on %I for select to authenticated using (org_id = (select current_org_id()))', t);
    execute format('create policy "admin write" on %I for all to authenticated using (org_id = (select current_org_id()) and is_admin()) with check (org_id = (select current_org_id()) and is_admin())', t);
  end loop;
end $$;

drop policy if exists "team read" on page_views;
create policy "team read" on page_views for select to authenticated using (org_id = (select current_org_id()));

-- Leads: members read, add and update; only admins delete.
drop policy if exists "team access" on leads;
drop policy if exists "team read" on leads;
drop policy if exists "team insert" on leads;
drop policy if exists "team update" on leads;
drop policy if exists "admin delete" on leads;
create policy "team read"    on leads for select to authenticated using (org_id = (select current_org_id()));
create policy "team insert"  on leads for insert to authenticated with check (org_id = (select current_org_id()));
create policy "team update"  on leads for update to authenticated using (org_id = (select current_org_id())) with check (org_id = (select current_org_id()));
create policy "admin delete" on leads for delete to authenticated using (org_id = (select current_org_id()) and is_admin());

-- ───────────── lead sharing stays inside the organisation ─────────────
create or replace function assign_new_lead()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  pick team_members%rowtype;
begin
  if new.assigned_to is not null and new.assigned_to <> '' then
    new.assigned_at := coalesce(new.assigned_at, now());
    return new;
  end if;
  if not coalesce((select auto_assign_leads from bot_settings where org_id = new.org_id), false) then
    return new;
  end if;
  -- one at a time per organisation, so two leads arriving together don't go to the same person
  perform pg_advisory_xact_lock(hashtext('assign_new_lead:' || new.org_id::text));
  select * into pick from team_members
   where org_id = new.org_id and active and auto_assign
   order by last_assigned_at nulls first, created_at
   limit 1;
  if found then
    new.assigned_to := pick.email;
    new.assigned_at := now();
    update team_members set last_assigned_at = now() where user_id = pick.user_id;
    insert into alerts (org_id, kind, title, body, link)
    values (new.org_id, 'lead_assigned', 'New lead for ' || coalesce(pick.name, pick.email),
            coalesce(new.name, 'A visitor') || coalesce(' · ' || new.organization, ''), '/leads');
  end if;
  return new;
end $$;

-- ───────────── reports ─────────────
-- These run as the signed-in user, so row level security already limits them to
-- the user's organisation. The weekly email (edge function, no signed-in user)
-- passes the organisation explicitly.
drop function if exists public.source_scoreboard(timestamptz);
create or replace function public.source_scoreboard(since timestamptz, p_org uuid default null)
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
    and (p_org is null or o.org_id = p_org)
  group by 1
  order by leads desc, found desc
  limit 50;
$$;
grant execute on function public.source_scoreboard(timestamptz, uuid) to authenticated, service_role;

-- live updates
do $$
begin
  begin alter publication supabase_realtime add table organizations; exception when others then null; end;
end $$;
