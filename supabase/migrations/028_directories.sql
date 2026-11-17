-- 028: Organisation searches in business directories (Yelp, Yellow Pages, Yell, Gelbe Seiten, True Local…)
-- and in other countries. Safe to run more than once.

-- which directory a "directory" search uses (ids in supabase/functions/finder/directories.ts)
alter table prospect_searches add column if not exists directory text;
-- which country map and directory searches look in (Google country code: in, us, ca, uk, de, au, ae…)
alter table prospect_searches add column if not exists country text not null default 'in';
