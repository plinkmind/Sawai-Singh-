-- 023: the six AI agents, their task queue, and website intelligence.
--
--   • agents          one row per organisation and agent, with its REAL status
--   • agent_tasks     the persistent job queue (survives restarts, retries, no duplicates)
--   • agent_runs      one row per attempt of a task (execution history)
--   • agent_activity  the readable log shown on the AI Agents page
--   • websites, website_pages, business_profiles, ideal_customer_profiles
--                     what the AI learned from the customer's website
--
-- Nothing here is simulated: an agent's status, counters and log lines are only
-- ever written by the database functions below when a real task is claimed,
-- finishes or fails.
--
-- Run AFTER 022. Safe to run again. Then deploy the functions and run 024.

-- ───────────── START / PAUSE / STOP per organisation ─────────────
alter table organizations add column if not exists agents_state text not null default 'stopped';
alter table organizations add column if not exists agents_state_at timestamptz;
alter table organizations add column if not exists agents_state_by text;
alter table organizations drop constraint if exists organizations_agents_state_check;
alter table organizations add constraint organizations_agents_state_check check (agents_state in ('stopped', 'running', 'paused'));

-- The organisation that was already live keeps working: its finder, autopilot and
-- reminders ran on their own schedules before, and now run as agent tasks.
update organizations set agents_state = 'running', agents_state_at = now(), agents_state_by = 'update'
 where is_default and agents_state_at is null;

-- ───────────── agents ─────────────
create table if not exists agents (
  org_id           uuid not null references organizations(id) on delete cascade,
  kind             text not null check (kind in ('orchestrator', 'web_scout', 'opportunity_finder', 'lead_qualifier', 'sales_rep', 'meeting_scheduler')),
  paused           boolean not null default false,
  every_minutes    int check (every_minutes is null or every_minutes between 5 and 43200),  -- null = the standard timing
  status           text not null default 'idle' check (status in ('active', 'working', 'idle', 'waiting', 'paused', 'error')),
  current_task     text,
  current_source   text,
  waiting_for      text,          -- why it can't work yet, in plain words (e.g. "Add your website")
  leads_found      int not null default 0,
  tasks_completed  int not null default 0,
  tasks_failed     int not null default 0,
  last_activity_at timestamptz,
  last_error       text,
  last_error_at    timestamptz,
  updated_at       timestamptz not null default now(),
  primary key (org_id, kind)
);

create table if not exists agent_tasks (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  agent        text not null,
  kind         text not null,
  payload      jsonb not null default '{}'::jsonb,
  dedupe_key   text,                       -- only one queued/running task per organisation and key
  status       text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  priority     int not null default 5,     -- lower runs first
  manual       boolean not null default false,  -- asked for by a person: runs even while the agents are stopped
  attempts     int not null default 0,
  max_attempts int not null default 3,
  run_after    timestamptz not null default now(),
  locked_at    timestamptz,
  locked_by    text,
  started_at   timestamptz,
  finished_at  timestamptz,
  source       text,                       -- what it is reading right now
  result       jsonb,
  error        text,
  created_by   text not null default 'schedule',
  created_at   timestamptz not null default now(),
  foreign key (org_id, agent) references agents (org_id, kind) on delete cascade
);
create unique index if not exists agent_tasks_live_key on agent_tasks (org_id, dedupe_key)
  where status in ('queued', 'running') and dedupe_key is not null;
create index if not exists agent_tasks_due_idx on agent_tasks (status, run_after);
create index if not exists agent_tasks_org_idx on agent_tasks (org_id, agent, status);
create index if not exists agent_tasks_recent_idx on agent_tasks (org_id, kind, finished_at desc);

create table if not exists agent_runs (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  task_id     uuid not null references agent_tasks(id) on delete cascade,
  agent       text not null,
  kind        text not null,
  attempt     int not null,
  status      text not null default 'running' check (status in ('running', 'done', 'failed', 'timed_out')),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  result      jsonb,
  error       text
);
create index if not exists agent_runs_task_idx on agent_runs (task_id, attempt);
create index if not exists agent_runs_org_idx on agent_runs (org_id, started_at desc);

create table if not exists agent_activity (
  id         bigint generated always as identity primary key,
  org_id     uuid not null references organizations(id) on delete cascade,
  agent      text not null,
  level      text not null default 'info' check (level in ('info', 'warn', 'error')),
  message    text not null,
  task_id    uuid,
  data       jsonb,
  created_at timestamptz not null default now()
);
create index if not exists agent_activity_org_idx on agent_activity (org_id, created_at desc);

-- ───────────── website intelligence ─────────────
create table if not exists websites (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null unique references organizations(id) on delete cascade,
  url             text not null,
  status          text not null default 'pending' check (status in ('pending', 'analysing', 'ready', 'error')),
  pages_read      int not null default 0,
  content_hash    text,          -- changes when the website's text changes
  last_crawled_at timestamptz,
  changed_at      timestamptz,   -- last time the content was different from before
  last_error      text,
  created_at      timestamptz not null default now()
);

-- the text of each page read: the searchable knowledge base the sales agent answers from
create table if not exists website_pages (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  website_id uuid not null references websites(id) on delete cascade,
  url        text not null,
  kind       text,               -- home | about | services | products | pricing | cases | faq | contact | other
  title      text,
  content    text not null,
  tsv        tsvector generated always as (to_tsvector('simple', coalesce(title, '') || ' ' || content)) stored,
  fetched_at timestamptz not null default now(),
  unique (org_id, url)
);
create index if not exists website_pages_tsv_idx on website_pages using gin (tsv);

create table if not exists business_profiles (
  org_id           uuid primary key references organizations(id) on delete cascade,
  website_id       uuid references websites(id) on delete set null,
  company_name     text,
  description      text,
  industry         text,
  business_model   text,
  products         jsonb not null default '[]'::jsonb,   -- [{ name, description }]
  services         jsonb not null default '[]'::jsonb,   -- [{ name, description }]
  target_geography jsonb not null default '[]'::jsonb,   -- ["Jaipur", "India"]
  ideal_customers  jsonb not null default '[]'::jsonb,   -- ["Schools", "Real estate developers"]
  keywords         jsonb not null default '[]'::jsonb,
  problems_solved  jsonb not null default '[]'::jsonb,
  advantages       jsonb not null default '[]'::jsonb,
  case_studies     jsonb not null default '[]'::jsonb,   -- [{ title, summary, url }]
  pricing          jsonb not null default '[]'::jsonb,   -- [{ item, price }] only what the website states
  method           text,          -- ai | rules  (how it was read)
  model            text,
  source_pages     jsonb not null default '[]'::jsonb,   -- the page addresses it was read from
  edited_at        timestamptz,   -- set when an admin corrects it by hand: the weekly re-read then leaves it alone
  updated_at       timestamptz not null default now()
);

create table if not exists ideal_customer_profiles (
  org_id          uuid primary key references organizations(id) on delete cascade,
  summary         text,
  industries      jsonb not null default '[]'::jsonb,
  organisation_types jsonb not null default '[]'::jsonb,  -- what to search for: "CBSE schools", "real estate developers"
  decision_makers jsonb not null default '[]'::jsonb,     -- job titles
  geographies     jsonb not null default '[]'::jsonb,
  buying_signals  jsonb not null default '[]'::jsonb,
  exclusions      jsonb not null default '[]'::jsonb,
  method          text,
  edited_at       timestamptz,
  updated_at      timestamptz not null default now()
);

-- ───────────── security ─────────────
do $$
declare t text;
begin
  -- read-only for members: only the database functions below (and the edge functions) write
  foreach t in array array['agents', 'agent_tasks', 'agent_runs', 'agent_activity', 'websites', 'website_pages'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "team read" on %I', t);
    execute format('create policy "team read" on %I for select to authenticated using (org_id = (select current_org_id()))', t);
    begin execute format('revoke insert, update, delete on %I from authenticated, anon', t); exception when others then null; end;
  end loop;
  -- what the AI learned can be corrected by an admin
  foreach t in array array['business_profiles', 'ideal_customer_profiles'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "team read" on %I', t);
    execute format('drop policy if exists "admin write" on %I', t);
    execute format('create policy "team read" on %I for select to authenticated using (org_id = (select current_org_id()))', t);
    execute format('create policy "admin write" on %I for all to authenticated using (org_id = (select current_org_id()) and is_admin()) with check (org_id = (select current_org_id()) and is_admin())', t);
  end loop;
end $$;

-- ───────────── helpers ─────────────
create or replace function agent_for_task(p_kind text) returns text language sql immutable as $$
  select case p_kind
    when 'analyze_website' then 'orchestrator'
    when 'scout_companies' then 'web_scout'
    when 'scan_sources'    then 'opportunity_finder'
    when 'qualify_leads'   then 'lead_qualifier'
    when 'outreach'        then 'sales_rep'
    when 'reminders'       then 'meeting_scheduler'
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
    else p_kind
  end;
$$;

-- standard timing of each agent's repeating task, in minutes
create or replace function agent_default_minutes(p_agent text) returns int language sql immutable as $$
  select case p_agent
    when 'orchestrator'       then 10080   -- re-read the website weekly
    when 'web_scout'          then 180
    when 'opportunity_finder' then 180
    when 'lead_qualifier'     then 360
    when 'sales_rep'          then 15
    when 'meeting_scheduler'  then 5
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
  end;
$$;

create or replace function ensure_agents(p_org uuid) returns void
language sql security definer set search_path = public as $$
  insert into agents (org_id, kind)
  select p_org, k from unnest(array['orchestrator', 'web_scout', 'opportunity_finder', 'lead_qualifier', 'sales_rep', 'meeting_scheduler']) k
  on conflict do nothing;
$$;

select ensure_agents(id) from organizations;

create or replace function log_agent(p_org uuid, p_agent text, p_level text, p_message text, p_task uuid default null, p_data jsonb default null)
returns void language sql security definer set search_path = public as $$
  insert into agent_activity (org_id, agent, level, message, task_id, data)
  values (p_org, p_agent, p_level, left(p_message, 500), p_task, p_data);
$$;

-- An agent's status, worked out from what is really in the queue.
create or replace function refresh_agent(p_org uuid, p_kind text) returns void
language plpgsql security definer set search_path = public as $$
declare
  a         agents%rowtype;
  org_state text;
  running   agent_tasks%rowtype;
  last_done agent_tasks%rowtype;
  st        text;
begin
  select * into a from agents where org_id = p_org and kind = p_kind;
  if not found then return; end if;
  select agents_state into org_state from organizations where id = p_org;
  select * into running from agent_tasks where org_id = p_org and agent = p_kind and status = 'running' order by started_at desc limit 1;
  if found then
    update agents set status = 'working', current_task = task_label(running.kind), current_source = running.source, updated_at = now()
     where org_id = p_org and kind = p_kind;
    return;
  end if;

  select * into last_done from agent_tasks
   where org_id = p_org and agent = p_kind and status in ('done', 'failed') order by finished_at desc limit 1;

  if org_state = 'paused' or a.paused then st := 'paused';
  elsif org_state = 'stopped' then st := 'idle';
  elsif last_done.status = 'failed' then st := 'error';
  elsif a.waiting_for is not null then st := 'waiting';
  elsif last_done.id is not null or exists (select 1 from agent_tasks where org_id = p_org and agent = p_kind and status = 'queued') then st := 'active';
  else st := 'idle';
  end if;

  update agents set status = st, current_task = null, current_source = null, updated_at = now()
   where org_id = p_org and kind = p_kind
     and (status is distinct from st or current_task is not null or current_source is not null);
end $$;

-- ───────────── the queue ─────────────
-- Adds a task. With a dedupe key, a second copy is never queued while one is
-- queued or running: the existing task's id comes back instead.
create or replace function enqueue_agent_task(
  p_org uuid, p_kind text, p_payload jsonb default '{}'::jsonb, p_dedupe text default null,
  p_run_after timestamptz default now(), p_priority int default 5, p_manual boolean default false, p_created_by text default 'schedule'
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  ag  text := agent_for_task(p_kind);
  tid uuid;
begin
  if ag is null then raise exception 'Unknown task: %', p_kind; end if;
  perform ensure_agents(p_org);
  insert into agent_tasks (org_id, agent, kind, payload, dedupe_key, run_after, priority, manual, created_by)
  values (p_org, ag, p_kind, coalesce(p_payload, '{}'::jsonb), p_dedupe, coalesce(p_run_after, now()), p_priority, p_manual, p_created_by)
  on conflict (org_id, dedupe_key) where status in ('queued', 'running') and dedupe_key is not null do nothing
  returning id into tid;
  if tid is null then
    select id into tid from agent_tasks where org_id = p_org and dedupe_key = p_dedupe and status in ('queued', 'running') limit 1;
  else
    perform refresh_agent(p_org, ag);
  end if;
  return tid;
end $$;

-- Queues each agent's repeating task when it is due. Only for organisations whose agents are running.
create or replace function plan_agent_tasks(p_org uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  r record;
  n int := 0;
  kind_ text;
  mins  int;
  last_ timestamptz;
begin
  for r in
    select a.org_id, a.kind as agent, a.every_minutes
      from agents a join organizations o on o.id = a.org_id
     where o.agents_state = 'running' and not a.paused and (p_org is null or a.org_id = p_org)
  loop
    kind_ := agent_repeating_task(r.agent);
    mins := coalesce(r.every_minutes, agent_default_minutes(r.agent));
    if exists (select 1 from agent_tasks where org_id = r.org_id and kind = kind_ and status in ('queued', 'running')) then continue; end if;
    select max(finished_at) into last_ from agent_tasks where org_id = r.org_id and kind = kind_ and status in ('done', 'failed');
    if last_ is null or last_ <= now() - make_interval(mins => mins) then
      perform enqueue_agent_task(r.org_id, kind_, '{}'::jsonb, kind_, now(), 5, false, 'schedule');
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- Hands out due tasks to a worker. One task per agent at a time; nobody else can
-- take the same task (row locks), so a task never runs twice at once.
create or replace function claim_agent_tasks(p_limit int default 10, p_worker text default 'worker', p_org uuid default null)
returns setof agent_tasks
language plpgsql security definer set search_path = public as $$
declare
  c    record;
  t    agent_tasks%rowtype;
  seen text[] := '{}';
  k    text;
  n    int := 0;
begin
  perform pg_advisory_xact_lock(hashtext('claim_agent_tasks'));
  for c in
    select q.id, q.org_id, q.agent
      from agent_tasks q
      join organizations o on o.id = q.org_id
      join agents a on a.org_id = q.org_id and a.kind = q.agent
     where q.status = 'queued' and q.run_after <= now()
       and (p_org is null or q.org_id = p_org)
       and (q.manual or (o.agents_state = 'running' and not a.paused))
     order by q.priority, q.run_after
     limit greatest(p_limit, 1) * 6
  loop
    k := c.org_id::text || ':' || c.agent;
    if k = any(seen) then continue; end if;
    if exists (select 1 from agent_tasks where org_id = c.org_id and agent = c.agent and status = 'running') then
      seen := seen || k;
      continue;
    end if;
    update agent_tasks
       set status = 'running', attempts = attempts + 1, locked_at = now(), locked_by = p_worker, started_at = now(), error = null
     where id = c.id and status = 'queued'
     returning * into t;
    if not found then continue; end if;
    insert into agent_runs (org_id, task_id, agent, kind, attempt) values (t.org_id, t.id, t.agent, t.kind, t.attempts);
    update agents set last_activity_at = now() where org_id = t.org_id and kind = t.agent;
    perform refresh_agent(t.org_id, t.agent);
    seen := seen || k;
    n := n + 1;
    return next t;
    exit when n >= p_limit;
  end loop;
end $$;

-- A worker says it is still alive, and what it is reading.
create or replace function agent_heartbeat(p_task uuid, p_source text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare t agent_tasks%rowtype;
begin
  update agent_tasks set locked_at = now(), source = coalesce(left(p_source, 200), source)
   where id = p_task and status = 'running' returning * into t;
  if not found then return false; end if;
  update agents set current_source = t.source, last_activity_at = now(), updated_at = now()
   where org_id = t.org_id and kind = t.agent;
  return true;
end $$;

-- A worker reports the outcome. A failure is retried later (2, 4, 8… minutes)
-- until max_attempts; then the task is marked failed and the agent shows the error.
-- Returns false when the task isn't running (already finished, cancelled or taken back).
create or replace function finish_agent_task(p_task uuid, p_ok boolean, p_result jsonb default null, p_error text default null, p_timed_out boolean default false)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  t       agent_tasks%rowtype;
  found_n int := 0;
  msg     text;
begin
  select * into t from agent_tasks where id = p_task for update;
  if not found or t.status <> 'running' then return false; end if;

  update agent_runs
     set finished_at = now(), result = p_result, error = left(p_error, 1000),
         status = case when p_ok then 'done' when p_timed_out then 'timed_out' else 'failed' end
   where task_id = t.id and attempt = t.attempts and status = 'running';

  if p_ok then
    if coalesce(p_result ->> 'leads_found', '') ~ '^\d{1,6}$' then found_n := (p_result ->> 'leads_found')::int; end if;
    update agent_tasks set status = 'done', finished_at = now(), result = p_result, error = null, locked_at = null, source = null where id = t.id;
    update agents
       set tasks_completed = tasks_completed + 1, leads_found = leads_found + found_n,
           waiting_for = nullif(left(p_result ->> 'waiting', 300), ''),
           last_activity_at = now(), last_error = null, last_error_at = null
     where org_id = t.org_id and kind = t.agent;
    msg := nullif(p_result ->> 'summary', '');
    if msg is not null then perform log_agent(t.org_id, t.agent, 'info', msg, t.id, p_result); end if;
  elsif t.attempts < t.max_attempts then
    update agent_tasks
       set status = 'queued', run_after = now() + make_interval(mins => (power(2, t.attempts))::int),
           error = left(p_error, 1000), locked_at = null, locked_by = null, source = null
     where id = t.id;
    perform log_agent(t.org_id, t.agent, 'warn',
      task_label(t.kind) || ': ' || coalesce(p_error, 'failed') || ' — will try again (attempt ' || t.attempts || ' of ' || t.max_attempts || ')', t.id);
  else
    update agent_tasks set status = 'failed', finished_at = now(), error = left(p_error, 1000), locked_at = null, source = null where id = t.id;
    update agents set tasks_failed = tasks_failed + 1, last_error = left(coalesce(p_error, 'failed'), 500), last_error_at = now(), last_activity_at = now()
     where org_id = t.org_id and kind = t.agent;
    perform log_agent(t.org_id, t.agent, 'error', task_label(t.kind) || ' failed: ' || coalesce(p_error, 'unknown error'), t.id);
  end if;

  perform refresh_agent(t.org_id, t.agent);
  return true;
end $$;

-- Takes back tasks whose worker went silent (crash, time limit), so they are
-- retried instead of hanging forever. Also clears out old history.
create or replace function recover_agent_tasks(p_stale_minutes int default 10) returns int
language plpgsql security definer set search_path = public as $$
declare
  r record;
  n int := 0;
begin
  for r in select id from agent_tasks where status = 'running' and locked_at < now() - make_interval(mins => p_stale_minutes) loop
    if finish_agent_task(r.id, false, null, 'The worker stopped before finishing (time limit or restart)', true) then n := n + 1; end if;
  end loop;
  if random() < 0.02 then
    delete from agent_tasks where status in ('done', 'failed', 'cancelled') and coalesce(finished_at, created_at) < now() - interval '30 days';
    delete from agent_activity where created_at < now() - interval '60 days';
  end if;
  return n;
end $$;

-- ───────────── what a signed-in admin can do ─────────────
create or replace function set_agents_state(p_state text) returns text
language plpgsql security definer set search_path = public as $$
declare
  org uuid := current_org_id();
  who text := (select email from team_members where user_id = auth.uid());
  k   text;
begin
  if org is null or not is_admin() then raise exception 'Only an admin can start or stop the agents.'; end if;
  if p_state not in ('running', 'paused', 'stopped') then raise exception 'Unknown state: %', p_state; end if;
  perform ensure_agents(org);
  update organizations set agents_state = p_state, agents_state_at = now(), agents_state_by = who where id = org;
  if p_state = 'stopped' then
    -- queued work is dropped; a task that is running right now finishes its current step and stops
    update agent_tasks set status = 'cancelled', finished_at = now() where org_id = org and status = 'queued' and not manual;
  end if;
  perform log_agent(org, 'orchestrator', 'info',
    case p_state when 'running' then 'Agents started' when 'paused' then 'Agents paused' else 'Agents stopped' end || ' by ' || coalesce(who, 'an admin'));
  if p_state = 'running' then perform plan_agent_tasks(org); end if;
  for k in select kind from agents where org_id = org loop perform refresh_agent(org, k); end loop;
  return p_state;
end $$;

create or replace function set_agent_paused(p_kind text, p_paused boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare org uuid := current_org_id();
begin
  if org is null or not is_admin() then raise exception 'Only an admin can pause an agent.'; end if;
  perform ensure_agents(org);
  update agents set paused = p_paused where org_id = org and kind = p_kind;
  if not found then raise exception 'Unknown agent: %', p_kind; end if;
  perform log_agent(org, p_kind, 'info', case when p_paused then 'Paused' else 'Resumed' end);
  if not p_paused then perform plan_agent_tasks(org); end if;
  perform refresh_agent(org, p_kind);
  return p_paused;
end $$;

create or replace function set_agent_timing(p_kind text, p_minutes int) returns int
language plpgsql security definer set search_path = public as $$
declare org uuid := current_org_id();
begin
  if org is null or not is_admin() then raise exception 'Only an admin can change the timing.'; end if;
  if p_minutes is not null and p_minutes not between 5 and 43200 then raise exception 'Choose between 5 minutes and 30 days.'; end if;
  update agents set every_minutes = p_minutes where org_id = org and kind = p_kind;
  if not found then raise exception 'Unknown agent: %', p_kind; end if;
  return p_minutes;
end $$;

-- "Do it now": queue one task straight away. Reading the website works even while
-- the agents are stopped (it is part of setting up); everything else needs them running.
create or replace function request_agent_task(p_kind text, p_payload jsonb default '{}'::jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  org uuid := current_org_id();
  who text := (select email from team_members where user_id = auth.uid());
begin
  if org is null or not is_admin() then raise exception 'Only an admin can do this.'; end if;
  if agent_for_task(p_kind) is null then raise exception 'Unknown task: %', p_kind; end if;
  if p_kind <> 'analyze_website' and (select agents_state from organizations where id = org) <> 'running' then
    raise exception 'Start the agents first.';
  end if;
  -- "Connect my website": remember the address; the task reads it from here
  if p_kind = 'analyze_website' and nullif(trim(p_payload ->> 'url'), '') is not null then
    declare u text := trim(p_payload ->> 'url');
    begin
      if u !~* '^https?://' then u := 'https://' || u; end if;
      if length(u) > 300 or u !~* '^https?://[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}(:[0-9]+)?(/[^[:space:]]*)?$' then
        raise exception 'Enter your website address, for example https://example.com';
      end if;
      insert into websites (org_id, url) values (org, u)
      on conflict (org_id) do update set url = excluded.url, status = 'pending', last_error = null
        where websites.url is distinct from excluded.url or websites.status = 'error';
    end;
  end if;
  return enqueue_agent_task(org, p_kind, '{}'::jsonb, p_kind, now(), 1, p_kind = 'analyze_website', coalesce(who, 'user'));
end $$;

-- the queue functions are for the edge functions only
do $$
declare f text;
begin
  foreach f in array array[
    'enqueue_agent_task(uuid, text, jsonb, text, timestamptz, int, boolean, text)',
    'plan_agent_tasks(uuid)', 'claim_agent_tasks(int, text, uuid)', 'agent_heartbeat(uuid, text)',
    'finish_agent_task(uuid, boolean, jsonb, text, boolean)', 'recover_agent_tasks(int)',
    'log_agent(uuid, text, text, text, uuid, jsonb)', 'refresh_agent(uuid, text)', 'ensure_agents(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
grant execute on function set_agents_state(text) to authenticated;
grant execute on function set_agent_paused(text, boolean) to authenticated;
grant execute on function set_agent_timing(text, int) to authenticated;
grant execute on function request_agent_task(text, jsonb) to authenticated;

-- a new organisation gets its six agents straight away
create or replace function organizations_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform ensure_agents(new.id);
  return new;
end $$;
drop trigger if exists organizations_agents on organizations;
create trigger organizations_agents after insert on organizations for each row execute function organizations_after_insert();

-- live updates on the AI Agents page
do $$
begin
  begin alter publication supabase_realtime add table agents; exception when others then null; end;
  begin alter publication supabase_realtime add table agent_activity; exception when others then null; end;
  begin alter publication supabase_realtime add table websites; exception when others then null; end;
end $$;
