-- PlinkMind Sales — Client Finder: verified organisations from Google Maps + their own websites + Hunter.io
-- Run AFTER 015: Supabase → SQL Editor → paste → Run

-- what you search for, e.g. "CBSE schools" in "Jaipur" for the Education offering
create table if not exists prospect_searches (
  id uuid primary key default gen_random_uuid(),
  query text not null,                 -- e.g. CBSE schools, real estate developers, multispeciality hospitals
  city text,                           -- e.g. Jaipur
  offering_id uuid references offerings(id) on delete set null,
  max_results int not null default 20 check (max_results between 5 and 60),
  every_days int not null default 7,   -- search again for new organisations every N days
  auto_email boolean not null default true,   -- Autopilot emails the verified ones by itself
  active boolean not null default true,
  last_run_at timestamptz,
  last_found int,
  last_error text,
  created_at timestamptz not null default now()
);
alter table prospect_searches enable row level security;
drop policy if exists "team access" on prospect_searches;
create policy "team access" on prospect_searches for all to authenticated using (true) with check (true);

-- organisations found become opportunities of kind "prospect"
alter table opportunities add column if not exists kind text not null default 'requirement';   -- requirement | prospect
alter table opportunities add column if not exists email_status text;      -- verified | domain_ok | risky | invalid
alter table opportunities add column if not exists email_source text;      -- website | hunter
alter table opportunities add column if not exists auto_contact boolean not null default true;
alter table opportunities add column if not exists place_id text;          -- Google place ID (the only Google data we keep)
alter table opportunities add column if not exists org_name text;
alter table opportunities add column if not exists search_id uuid references prospect_searches(id) on delete set null;
create index if not exists opportunities_kind_idx on opportunities (kind, status);

-- Hunter.io credits used this month (free plan: 50)
alter table bot_settings add column if not exists hunter_credit_limit int not null default 50;
alter table bot_settings add column if not exists hunter_used jsonb not null default '{}'::jsonb;
