-- 037: customer companies work with the owner's AI, and start by themselves.
--
--   • Shared AI: a company without its own AI model uses the one saved in the owner's own company
--     (Bot knowledge → Autopilot). The key stays on the server: a company never sees the key, the
--     address or the model. Each company has a daily limit, set on Settings → Companies.
--     A company that connects its own AI uses that one instead.
--   • Automatic start: a NEW company adds its website, what it sells and its Brevo account. As soon as
--     all three are there, its agents and the Autopilot are switched on, once. If they pause or stop
--     them later, they stay that way.
--   • Replies: when the owner has a Brevo reply domain connected, new companies without one of their
--     own use it, so the bot can read their clients' answers.
--
-- Companies that exist already get the shared AI, but are NOT started automatically and keep getting
-- replies where they get them now.
--
-- Run AFTER 036. Safe to run again.

create table if not exists org_plans (
  org_id          uuid primary key references organizations(id) on delete cascade,
  shared_ai       boolean not null default true,
  ai_daily_limit  int not null default 300 check (ai_daily_limit between 0 and 100000),
  shared_replies  boolean not null default false,
  auto_start      boolean not null default false,
  auto_started_at timestamptz
);
create table if not exists ai_usage (
  org_id uuid not null references organizations(id) on delete cascade,
  day    date not null,
  calls  int not null default 0,
  primary key (org_id, day)
);
-- no policies: only the server and the functions below read or change them
alter table org_plans enable row level security;
alter table ai_usage enable row level security;
revoke all on org_plans, ai_usage from anon, authenticated;

insert into org_plans (org_id) select id from organizations where not is_default on conflict (org_id) do nothing;

create or replace function ai_day() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

-- One AI request on the owner's model. false = not allowed, or the day's limit is used up.
-- p_share: background searching may use only this part of the limit, so the chatbot and replies keep some.
create or replace function use_shared_ai(p_org uuid, p_share numeric default 1) returns boolean
language plpgsql security definer set search_path = public as $$
declare lim int; n int;
begin
  select floor(p.ai_daily_limit * least(greatest(p_share, 0), 1)) into lim
    from org_plans p join organizations o on o.id = p.org_id
   where p.org_id = p_org and p.shared_ai and o.disabled_at is null;
  if lim is null or lim < 1 then return false; end if;
  insert into ai_usage as u (org_id, day, calls) values (p_org, ai_day(), 1)
  on conflict (org_id, day) do update set calls = u.calls + 1 where u.calls < lim
  returning calls into n;
  return n is not null;
end $$;

-- What is set up for one organisation. Never contains a key, address or model.
create or replace function org_setup(p_org uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with own as (select * from bot_settings where org_id = p_org),
  boss as (select b.* from bot_settings b join organizations o on o.id = b.org_id where o.is_default),
  plan as (select * from org_plans where org_id = p_org)
  select jsonb_build_object(
    'ai', case
      when exists (select 1 from own where nullif(trim(ai_base_url), '') is not null and nullif(trim(ai_model), '') is not null) then 'own'
      when exists (select 1 from plan where shared_ai)
       and exists (select 1 from boss where nullif(trim(ai_base_url), '') is not null and nullif(trim(ai_model), '') is not null) then 'shared'
    end,
    'ai_used', coalesce((select calls from ai_usage where org_id = p_org and day = ai_day()), 0),
    'ai_limit', (select ai_daily_limit from plan),
    'replies', case
      when exists (select 1 from own where email_via = 'gmail') then 'gmail'
      when exists (select 1 from own where inbound_connected and nullif(trim(reply_domain), '') is not null) then 'own'
      when exists (select 1 from plan where shared_replies)
       and exists (select 1 from boss where inbound_connected and nullif(trim(reply_domain), '') is not null) then 'shared'
    end,
    'website', exists (select 1 from websites where org_id = p_org and status in ('ready', 'error')), -- error: the site can't be read, but the offerings can be typed in
    'offerings', (select count(*) from offerings where org_id = p_org and active is not false),
    'email', exists (select 1 from own where email_via = 'gmail'
                       and exists (select 1 from app_secrets where org_id = p_org and name = 'gmail_refresh_token'))
          or (exists (select 1 from own where nullif(trim(sender_email), '') is not null)
              and exists (select 1 from app_secrets where org_id = p_org and name = 'brevo_key')),
    'auto_start', coalesce((select auto_start and auto_started_at is null from plan), false)
  )
$$;

create or replace function my_setup() returns jsonb
language sql stable security definer set search_path = public as $$ select org_setup(current_org_id()) $$;

-- Switches on every new company whose setup is complete (p_org = only this one). Returns how many.
create or replace function auto_start_companies(p_org uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare r record; st jsonb; n int := 0;
begin
  for r in
    select p.org_id from org_plans p join organizations o on o.id = p.org_id
     where p.auto_start and p.auto_started_at is null and o.disabled_at is null
       and (p_org is null or p.org_id = p_org)
       -- somebody there already paused or stopped the agents: respect it
       and (o.agents_state = 'running' or (o.agents_state = 'stopped' and o.agents_state_at is null))
     for update of p skip locked
  loop
    st := org_setup(r.org_id);
    continue when not ((st ->> 'website')::boolean and (st ->> 'offerings')::int > 0 and (st ->> 'email')::boolean);
    update org_plans set auto_started_at = now() where org_id = r.org_id;
    update bot_settings set autopilot_on = true, auto_sources = true, setup_done = true,
           target_market = coalesce(nullif(trim(target_market), ''), 'country'),
           target_country = case when target_market = 'worldwide' then target_country else coalesce(nullif(trim(target_country), ''), 'India') end
     where org_id = r.org_id;
    perform ensure_agents(r.org_id);
    update organizations set agents_state = 'running', agents_state_at = now(), agents_state_by = 'automatic start' where id = r.org_id;
    perform log_agent(r.org_id, 'orchestrator', 'info', 'Setup complete: agents and Autopilot started by themselves');
    perform plan_agent_tasks(r.org_id);
    insert into alerts (org_id, kind, title, body, link) values (r.org_id, 'info', 'Your automation has started',
      'Website, offerings and email are set up. The agents now look for buyers and write to good matches. Pause them any time in Automation.', '/automation');
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function use_shared_ai(uuid, numeric), org_setup(uuid), my_setup(), auto_start_companies(uuid) from public, anon, authenticated;
grant execute on function use_shared_ai(uuid, numeric), org_setup(uuid), auto_start_companies(uuid) to service_role;
grant execute on function my_setup() to authenticated;

-- A company the owner creates: same as 033, plus its plan.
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
  update bot_settings set alert_emails = lower(p_email) where org_id = org and nullif(trim(alert_emails), '') is null;
  insert into org_plans (org_id, shared_replies, auto_start) values (org, true, true)
  on conflict (org_id) do nothing;
  return org;
end $$;
revoke all on function setup_company(uuid, text, text, text) from public, anon, authenticated;
grant execute on function setup_company(uuid, text, text, text) to service_role;
