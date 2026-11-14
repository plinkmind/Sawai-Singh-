-- PlinkMind Sales — automatic sources (the finder builds its own searches from your Offerings)
-- Run AFTER 005: Supabase → SQL Editor → paste → Run

-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

alter table opportunity_sources add column if not exists auto boolean not null default false;
alter table opportunity_sources add column if not exists auto_key text;
create unique index if not exists opportunity_sources_auto_key on opportunity_sources (auto_key);

-- on = the finder creates and updates searches for every active offering by itself
alter table bot_settings add column if not exists auto_sources boolean not null default true;

-- the four starter Freelancer searches are now created automatically per offering
delete from opportunity_sources
where auto = false
  and kind = 'freelancer'
  and name in ('Freelancer · AR / VR projects', 'Freelancer · 360 virtual tours', 'Freelancer · Drone video & survey', 'Freelancer · Unity 3D / XR apps');
