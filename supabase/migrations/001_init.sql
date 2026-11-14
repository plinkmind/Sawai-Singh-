-- PlinkMind Sales — database schema
-- Run this once in Supabase: Dashboard → SQL Editor → paste → Run

-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

create extension if not exists pgcrypto;

-- ───────────── Knowledge: what the bot is allowed to talk about ─────────────
create table if not exists offerings (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text,
  description text,
  use_cases text,
  target_customers text,
  price_range text,
  link text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  start_at timestamptz not null,
  end_at timestamptz,
  venue text,
  city text,
  registration_link text,
  offering_ids uuid[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists faqs (
  id uuid primary key default gen_random_uuid(),
  question text not null,
  answer text not null,
  created_at timestamptz not null default now()
);

create table if not exists bot_settings (
  id int primary key default 1 check (id = 1),
  company_name text not null default 'PlinkMind',
  about text default 'PlinkMind builds immersive AR, VR and XR solutions for marketing, education, real estate, healthcare and drone-based services.',
  tone text default 'Friendly, professional and concise. Sound like a helpful sales consultant, not a robot.',
  greeting text default 'Hi! 👋 Welcome to PlinkMind. Are you exploring VR/XR, AR/VR education, drones, real estate or healthcare solutions? I can help you find the right fit.',
  handoff_message text default 'I have asked a member of our team to join this chat. They will reply here shortly.',
  contact_phone text,
  contact_email text,
  website text default 'https://plinkmind.world',
  updated_at timestamptz not null default now()
);
insert into bot_settings (id) values (1) on conflict (id) do nothing;

-- ───────────── Sales: leads, conversations, messages ─────────────
create table if not exists leads (
  id uuid primary key default gen_random_uuid(),
  name text,
  phone text,
  email text,
  organization text,
  city text,
  interest text,
  offering_id uuid references offerings(id) on delete set null,
  event_id uuid references events(id) on delete set null,
  requirement text,
  score int not null default 0 check (score between 0 and 100),
  stage text not null default 'new'
    check (stage in ('new','qualified','demo_booked','proposal','won','lost')),
  deal_value numeric not null default 0,
  source text not null default 'website',
  notes text,
  assigned_to text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists conversations (
  id uuid primary key default gen_random_uuid(),
  visitor_id text not null,
  channel text not null default 'website',
  status text not null default 'bot' check (status in ('bot','human','closed')),
  lead_id uuid references leads(id) on delete set null,
  page_url text,
  unread boolean not null default true,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists conversations_visitor_idx on conversations (visitor_id, created_at desc);
create index if not exists conversations_last_idx on conversations (last_message_at desc);

create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations(id) on delete cascade,
  role text not null check (role in ('visitor','bot','agent')),
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists messages_conv_idx on messages (conversation_id, created_at);

-- keep leads.updated_at fresh
create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists leads_touch on leads;
create trigger leads_touch before update on leads for each row execute function touch_updated_at();

-- ───────────── Security ─────────────
-- Only logged-in team members can use the admin app.
-- Website visitors never touch tables directly: the "chat" edge function does it with the service key.
alter table offerings     enable row level security;
alter table events        enable row level security;
alter table faqs          enable row level security;
alter table bot_settings  enable row level security;
alter table leads         enable row level security;
alter table conversations enable row level security;
alter table messages      enable row level security;

-- (skipped once organisations exist: 022_organizations.sql owns the security rules from then on)
do $$
declare t text;
begin
  if to_regclass('public.organizations') is not null then return; end if;
  foreach t in array array['offerings','events','faqs','bot_settings','leads','conversations','messages'] loop
    execute format('drop policy if exists "team access" on %I', t);
    execute format('create policy "team access" on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- live updates in the Inbox
do $$
begin
  begin alter publication supabase_realtime add table messages; exception when others then null; end;
  begin alter publication supabase_realtime add table conversations; exception when others then null; end;
end $$;

-- ───────────── Starter offerings (edit these in the admin panel) ─────────────
insert into offerings (name, category, description, use_cases, target_customers)
select * from (values
  ('VR / XR Experiences', 'VR/XR',
   'Custom virtual, augmented and mixed reality experiences for brands, including AR marketing campaigns, AR packaging and immersive events.',
   'AR packaging, AR marketing campaigns, immersive event and exhibition experiences, VR product showrooms',
   'Brands, marketing teams, event organisers, retailers'),
  ('Education by XR / VR / AR', 'Education',
   'Immersive learning content and VR/AR labs that let students explore concepts in 3D.',
   'Virtual science labs, 3D lessons, skill training simulations, VR classrooms',
   'Schools, colleges, coaching institutes, training centres'),
  ('Drone Solutions', 'Drone',
   'Drone-based services and solutions.',
   'Aerial photography and video, site surveys, inspections',
   'Real estate developers, construction, agriculture, events'),
  ('Real Estate (AR / VR / 360 Tours)', 'Real Estate',
   'AR portal and 360° virtual tours so buyers can visit a show home anywhere, anytime.',
   'Virtual show homes, 360° property tours, AR walkthroughs of under-construction projects',
   'Builders, developers, real estate agents'),
  ('Healthcare XR', 'Healthcare',
   'Immersive VR/AR solutions for healthcare.',
   'Medical training simulations, patient education, therapy and rehab experiences',
   'Hospitals, medical colleges, clinics')
) as v(name, category, description, use_cases, target_customers)
where not exists (select 1 from offerings);
