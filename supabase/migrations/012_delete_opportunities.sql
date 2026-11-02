-- PlinkMind Sales — delete opportunities you don't want
-- Run AFTER 010: Supabase → SQL Editor → paste → Run
--
-- "Deleted" opportunities are hidden everywhere in the app. The row is kept (only its address/title key),
-- so the finder knows it has seen it and never adds the same opportunity back.

alter table opportunities drop constraint if exists opportunities_status_check;
alter table opportunities add constraint opportunities_status_check
  check (status in ('new', 'contacted', 'dismissed', 'waste', 'deleted'));
