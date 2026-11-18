-- 029: heavy agents that share one Edge Function never run at the same time.
--
-- Web Scout and Opportunity Finder both run in the "finder" function; the AI Sales Representative
-- and Lead Qualification both run in "autopilot". Supabase may put two requests to the same function
-- in one worker, which then shares 256 MB of memory and one time limit: two heavy runs together
-- were stopped together (seen as "The worker stopped before finishing"). Now the second one waits
-- until the first is done (no attempt is used up while it waits).
-- Also: a run that went silent is taken back after 7 minutes (no run can last longer on Supabase),
-- and the message says what it was doing when it stopped. Safe to run more than once.

create or replace function agent_group(p_agent text) returns text
language sql immutable as $$
  select case
    when p_agent in ('web_scout', 'opportunity_finder') then 'finder'
    when p_agent in ('sales_rep', 'lead_qualifier') then 'autopilot'
    else p_agent
  end
$$;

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
    -- one task at a time per group of agents sharing a function (finder / autopilot), per organisation
    k := c.org_id::text || ':' || agent_group(c.agent);
    if k = any(seen) then continue; end if;
    if exists (select 1 from agent_tasks
                where org_id = c.org_id and status = 'running' and agent_group(agent) = agent_group(c.agent)) then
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

create or replace function recover_agent_tasks(p_stale_minutes int default 7) returns int
language plpgsql security definer set search_path = public as $$
declare
  r record;
  n int := 0;
begin
  for r in select id, source from agent_tasks where status = 'running' and locked_at < now() - make_interval(mins => p_stale_minutes) loop
    if finish_agent_task(r.id, false, null,
         'The worker stopped before finishing (Supabase time, CPU or memory limit)'
         || coalesce(' while: ' || nullif(r.source, ''), ''), true) then n := n + 1; end if;
  end loop;
  if random() < 0.02 then
    delete from agent_tasks where status in ('done', 'failed', 'cancelled') and coalesce(finished_at, created_at) < now() - interval '30 days';
    delete from agent_activity where created_at < now() - interval '60 days';
  end if;
  return n;
end $$;

revoke all on function claim_agent_tasks(int, text, uuid) from public, anon, authenticated;
revoke all on function recover_agent_tasks(int) from public, anon, authenticated;
grant execute on function claim_agent_tasks(int, text, uuid) to service_role;
grant execute on function recover_agent_tasks(int) to service_role;
