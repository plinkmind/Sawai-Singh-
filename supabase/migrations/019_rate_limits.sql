-- 019: rate limits for the public chatbot.
-- Stops a script from flooding Leads / Inbox (and using up AI quota) by
-- inventing new visitor ids: limits now also apply per IP address.
-- Safe to run again.

-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

create table if not exists rate_hits (
  id      bigint generated always as identity primary key,
  bucket  text        not null,
  hit_at  timestamptz not null default now()
);
create index if not exists rate_hits_bucket_time on rate_hits (bucket, hit_at desc);

alter table rate_hits enable row level security;
-- no policies: only the edge functions (service role) can read or write it

-- Records one hit and says whether it is still within the limit.
-- rate_hit('chat:msg:1.2.3.4', 30, 60) → true while that IP sent < 30 in the last 60 s.
create or replace function rate_hit(p_bucket text, p_max int, p_window_seconds int)
returns boolean
language plpgsql
as $$
declare
  n int;
begin
  -- one lock per bucket, so two requests at the same moment can't both slip through
  perform pg_advisory_xact_lock(hashtext(p_bucket));
  select count(*) into n from rate_hits
   where bucket = p_bucket and hit_at > now() - make_interval(secs => p_window_seconds);
  if n >= p_max then
    return false;
  end if;
  insert into rate_hits (bucket) values (p_bucket);
  -- tidy up now and then (about 1 call in 50)
  if random() < 0.02 then
    delete from rate_hits where hit_at < now() - interval '1 day';
  end if;
  return true;
end;
$$;

revoke all on function rate_hit(text, int, int) from public, anon, authenticated;
grant execute on function rate_hit(text, int, int) to service_role;
