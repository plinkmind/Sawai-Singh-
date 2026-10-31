-- PlinkMind Sales — automatic sources (the finder builds its own searches from your Offerings)
-- Run AFTER 005: Supabase → SQL Editor → paste → Run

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
