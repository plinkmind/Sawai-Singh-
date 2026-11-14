-- PlinkMind Sales — contact rule, free OpenStreetMap searches, Get started page
-- Run AFTER 017: Supabase → SQL Editor → paste → Run. Safe to run again.

-- 1. Contact rule: only keep opportunities, organisations and leads that have an email or a phone number.
--    Turn it off in Bot knowledge → Company if you also want results without contact details.
-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

alter table bot_settings add column if not exists require_contact boolean not null default true;

-- 2. Get started page: where you sell (used to build "Find clients" searches automatically)
alter table bot_settings add column if not exists target_cities text;          -- e.g. Jaipur, Delhi, Mumbai
alter table bot_settings add column if not exists setup_done boolean not null default false;

-- 3. What the last automatic finder run did (shows that the 3-hourly schedule is working)
alter table bot_settings add column if not exists finder_last_run jsonb;

-- 4. Searches created automatically by Get started (so they can be rebuilt without touching yours)
alter table prospect_searches add column if not exists auto boolean not null default false;

-- Find clients searches can now use provider 'osm' (OpenStreetMap, free, no key).
-- prospect_searches.provider has no fixed list of values, so nothing else is needed.

-- 5. Faster "with contact" filters on Opportunities
create index if not exists opportunities_contact_idx on opportunities (status)
  where contact_email is not null or contact_phone is not null;
