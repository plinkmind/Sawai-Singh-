-- PlinkMind Sales — Opportunity Finder, Calls and Alerts
-- Run AFTER 001–004: Supabase → SQL Editor → paste → Run

-- ───────────── Where the finder looks ─────────────
-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

create table if not exists opportunity_sources (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'rss' check (kind in ('rss', 'freelancer')),
  url text,                    -- RSS / Atom feed URL (Google Alerts "Deliver to: RSS feed")
  query text,                  -- search words (Freelancer)
  offering_id uuid references offerings(id) on delete set null,   -- optional hint
  active boolean not null default true,
  last_fetched_at timestamptz,
  last_found int,
  last_error text,
  created_at timestamptz not null default now()
);

-- ───────────── What it found ─────────────
create table if not exists opportunities (
  id uuid primary key default gen_random_uuid(),
  source_id uuid references opportunity_sources(id) on delete set null,
  source_name text,
  url text not null unique,
  title text not null,
  summary text,
  published_at timestamptz,
  offering_id uuid references offerings(id) on delete set null,
  match_score int not null default 0,
  matched text[] not null default '{}',
  contact_email text,
  contact_phone text,
  budget text,
  status text not null default 'new' check (status in ('new', 'contacted', 'dismissed')),
  lead_id uuid references leads(id) on delete set null,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists opportunities_status_idx on opportunities (status, match_score desc, created_at desc);

-- every email the app sends
create table if not exists email_log (
  id uuid primary key default gen_random_uuid(),
  to_email text not null,
  subject text,
  kind text,                        -- opportunity | alert | test
  opportunity_id uuid references opportunities(id) on delete set null,
  sent_by text,
  provider_id text,
  created_at timestamptz not null default now()
);

-- people who said "no" — the app refuses to email them again
create table if not exists do_not_contact (
  email text primary key,
  reason text,
  created_at timestamptz not null default now()
);

-- ───────────── Calls booked by the chatbot or the team ─────────────
create table if not exists calls (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references leads(id) on delete set null,
  conversation_id uuid references conversations(id) on delete set null,
  name text,
  phone text,
  email text,
  organization text,
  topic text,
  scheduled_at timestamptz,         -- null = visitor asked for "another time"; team sets it
  requested_time text,              -- what the visitor typed / picked
  status text not null default 'scheduled'
    check (status in ('requested', 'scheduled', 'done', 'missed', 'cancelled')),
  booked_via text not null default 'chatbot',
  notes text,
  reminder_sent boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists calls_when_idx on calls (status, scheduled_at);
drop trigger if exists calls_touch on calls;
create trigger calls_touch before update on calls for each row execute function touch_updated_at();

-- in-app alerts (bell + sound in the dashboard)
create table if not exists alerts (
  id uuid primary key default gen_random_uuid(),
  kind text not null,               -- call_booked | call_soon | info
  title text not null,
  body text,
  link text,
  read boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists alerts_created_idx on alerts (created_at desc);

-- ───────────── Settings ─────────────
alter table bot_settings add column if not exists sender_name text default 'PlinkMind';
alter table bot_settings add column if not exists sender_email text;           -- must be verified in Brevo
alter table bot_settings add column if not exists alert_emails text;           -- comma separated
alter table bot_settings add column if not exists call_hours text default '11:00,15:00,17:00';   -- India time
alter table bot_settings add column if not exists finder_min_score int default 35;
alter table bot_settings add column if not exists daily_email_limit int default 100;

-- extra words the finder should match for an offering
alter table offerings add column if not exists keywords text;

-- ───────────── Security ─────────────
alter table opportunity_sources enable row level security;
alter table opportunities       enable row level security;
alter table email_log           enable row level security;
alter table do_not_contact      enable row level security;
alter table calls               enable row level security;
alter table alerts              enable row level security;

-- (skipped once organisations exist: 022_organizations.sql owns the security rules from then on)
do $$
declare t text;
begin
  if to_regclass('public.organizations') is not null then return; end if;
  foreach t in array array['opportunity_sources','opportunities','email_log','do_not_contact','calls','alerts'] loop
    execute format('drop policy if exists "team access" on %I', t);
    execute format('create policy "team access" on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- live updates for alerts and calls
do $$
begin
  begin alter publication supabase_realtime add table alerts; exception when others then null; end;
  begin alter publication supabase_realtime add table calls; exception when others then null; end;
end $$;

-- ───────────── Starter sources: Freelancer.com searches (edit in the app) ─────────────
insert into opportunity_sources (name, kind, query)
select * from (values
  ('Freelancer · AR / VR projects', 'freelancer', 'augmented reality virtual reality'),
  ('Freelancer · 360 virtual tours', 'freelancer', '360 virtual tour'),
  ('Freelancer · Drone video & survey', 'freelancer', 'drone'),
  ('Freelancer · Unity 3D / XR apps', 'freelancer', 'unity 3d vr')
) as v(name, kind, query)
where not exists (select 1 from opportunity_sources);
