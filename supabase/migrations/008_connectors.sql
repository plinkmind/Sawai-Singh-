-- PlinkMind Sales — platform connectors, website import and automatic leads
-- Run AFTER 007: Supabase → SQL Editor → paste → Run

-- new source type: watch any public listing page (iDEX challenges, tender portals…) for new items
alter table opportunity_sources drop constraint if exists opportunity_sources_kind_check;
alter table opportunity_sources add constraint opportunity_sources_kind_check check (kind in ('rss', 'freelancer', 'webpage'));
alter table opportunity_sources add column if not exists follow boolean not null default false;  -- also read each new item's own page
alter table opportunity_sources add column if not exists preset text;                            -- which ready-made connector it came from

-- duplicates are now detected by a key (web pages can change their links every visit)
alter table opportunities add column if not exists dedupe_key text;
update opportunities set dedupe_key = url where dedupe_key is null;
create unique index if not exists opportunities_dedupe_key on opportunities (dedupe_key);
alter table opportunities drop constraint if exists opportunities_url_key;
create index if not exists opportunities_url_idx on opportunities (url);

-- links the finder has already looked at (so it doesn't re-read them every run)
create table if not exists seen_items (
  key text primary key,
  seen_at timestamptz not null default now()
);
alter table seen_items enable row level security;
drop policy if exists "team access" on seen_items;
create policy "team access" on seen_items for all to authenticated using (true) with check (true);

-- settings
alter table bot_settings add column if not exists auto_lead_score int default 70;   -- matches at/above this become leads automatically (0 = off)
alter table bot_settings add column if not exists website_url text default 'https://plinkmind.world';
