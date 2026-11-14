-- PlinkMind Sales — delete opportunities you don't want
-- Run AFTER 010: Supabase → SQL Editor → paste → Run
--
-- "Deleted" opportunities are hidden everywhere in the app. The row is kept (only its address/title key),
-- so the finder knows it has seen it and never adds the same opportunity back.

-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

alter table opportunities drop constraint if exists opportunities_status_check;
alter table opportunities add constraint opportunities_status_check
  check (status in ('new', 'contacted', 'dismissed', 'waste', 'deleted'));
