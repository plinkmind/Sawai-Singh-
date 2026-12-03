-- 032: selling the app to companies.
--
--   • The owner (an admin of the original organisation) creates each customer company
--     with a login and password on Settings → Companies. Nobody can sign themselves up.
--   • A company can be disabled: its people can't sign in or see data, its bot and
--     searches stop. Nothing is deleted; enabling it brings everything back.
--
-- Run AFTER 031. Safe to run again.

alter table organizations add column if not exists disabled_at timestamptz;
alter table organizations add column if not exists disabled_reason text;

-- The signed-in user's organisation: none when they are turned off or their company is disabled.
-- (Row level security uses this, so a disabled company's open sessions see nothing at once.)
create or replace function current_org_id() returns uuid
language sql stable security definer set search_path = public as $$
  select m.org_id
    from team_members m
    join organizations o on o.id = m.org_id
   where m.user_id = auth.uid() and m.active and o.disabled_at is null;
$$;

-- Is the signed-in user the owner of the app (an active admin of the original organisation)?
create or replace function is_platform_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from team_members m join organizations o on o.id = m.org_id
     where m.user_id = auth.uid() and m.active and m.role = 'admin' and o.is_default and o.disabled_at is null
  );
$$;
grant execute on function is_platform_owner() to authenticated;

-- A new login:
--   • invited on the Team page (last 15 minutes) → joins that organisation;
--   • created by the owner on Settings → Companies (app_metadata.plinkmind_company) → a new organisation;
--   • the very first login of a new installation → becomes admin of the original organisation;
--   • anyone else (signed up on their own) → no organisation, so they see nothing.
create or replace function handle_new_team_member()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  inv  org_invites%rowtype;
  org  uuid;
  nm   text;
begin
  if new.email is null then return new; end if;
  if exists (select 1 from team_members where user_id = new.id) then return new; end if;

  select * into inv from org_invites where email = lower(new.email) and created_at > now() - interval '15 minutes';
  if found then
    insert into team_members (user_id, email, role, name, org_id)
    values (new.id, lower(new.email), inv.role, inv.name, inv.org_id)
    on conflict (user_id) do nothing;
    delete from org_invites where email = lower(new.email);
    return new;
  end if;

  -- a brand-new installation: the first person owns the original organisation
  if not exists (select 1 from team_members) then
    select id into org from organizations where is_default;
    if org is not null then
      insert into team_members (user_id, email, role, org_id) values (new.id, lower(new.email), 'admin', org)
      on conflict (user_id) do nothing;
      return new;
    end if;
  end if;

  -- only the owner creates companies (the flag can only be set with the service key)
  if coalesce(new.raw_app_meta_data ->> 'plinkmind_company', '') <> 'true' then
    return new;
  end if;

  nm := left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'company'), ''), initcap(split_part(split_part(lower(new.email), '@', 2), '.', 1)), 'My company'), 80);
  insert into organizations (name, created_by) values (nm, new.id) returning id into org;
  insert into team_members (user_id, email, role, name, org_id)
  values (new.id, lower(new.email), 'admin', nullif(trim(new.raw_user_meta_data ->> 'name'), ''), org)
  on conflict (user_id) do nothing;
  insert into bot_settings (org_id, company_name, sender_name, bot_signature)
  values (org, nm, nm, nm || ' Sales Assistant')
  on conflict (org_id) do nothing;
  return new;
end $$;
