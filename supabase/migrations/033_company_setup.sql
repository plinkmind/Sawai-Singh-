-- 033: Settings → Companies sets up each new company explicitly.
--
-- Supabase stores a new login's app_metadata just after creating the login, so the sign-up
-- trigger can't see the "company" flag in time. The Companies screen now calls setup_company()
-- right after creating the login. Only the server (service key) can call it.
--
-- Run AFTER 032. Safe to run again.

create or replace function setup_company(p_user uuid, p_email text, p_company text, p_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  org uuid;
  nm  text := left(coalesce(nullif(trim(p_company), ''), 'My company'), 80);
begin
  select org_id into org from team_members where user_id = p_user;
  if org is not null then return org; end if; -- already set up (e.g. a retry)
  insert into organizations (name, created_by) values (nm, p_user) returning id into org;
  insert into team_members (user_id, email, role, name, org_id)
  values (p_user, lower(p_email), 'admin', nullif(trim(coalesce(p_name, '')), ''), org);
  insert into bot_settings (org_id, company_name, sender_name, bot_signature)
  values (org, nm, nm, nm || ' Sales Assistant')
  on conflict (org_id) do nothing;
  return org;
end $$;
revoke all on function setup_company(uuid, text, text, text) from public, anon, authenticated;

-- The sign-up trigger, using setup_company(). Also: on a brand-new installation the first
-- person's company name (if given) replaces the placeholder name of the original organisation.
create or replace function handle_new_team_member()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  inv  org_invites%rowtype;
  org  uuid;
  nm   text := nullif(trim(coalesce(new.raw_user_meta_data ->> 'company', '')), '');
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
      insert into team_members (user_id, email, role, name, org_id)
      values (new.id, lower(new.email), 'admin', nullif(trim(coalesce(new.raw_user_meta_data ->> 'name', '')), ''), org)
      on conflict (user_id) do nothing;
      if nm is not null then
        update organizations set name = left(nm, 80) where id = org;
        update bot_settings set company_name = left(nm, 80), sender_name = left(nm, 80), bot_signature = left(nm, 80) || ' Sales Assistant' where org_id = org;
      end if;
      return new;
    end if;
  end if;

  -- a company created on Settings → Companies (when the flag is already there; otherwise the server calls setup_company)
  if coalesce(new.raw_app_meta_data ->> 'plinkmind_company', '') = 'true' then
    perform setup_company(new.id, new.email, coalesce(nm, initcap(split_part(split_part(lower(new.email), '@', 2), '.', 1))), new.raw_user_meta_data ->> 'name');
  end if;
  -- anyone else (signed up on their own): no organisation
  return new;
end $$;
