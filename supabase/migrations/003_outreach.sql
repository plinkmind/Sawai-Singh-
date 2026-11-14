-- PlinkMind Sales — Outreach (Phase 3)
-- Run AFTER 001 and 002: Supabase → SQL Editor → paste → Run

-- people you contact personally (principals, coordinators, school group owners)
-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

create table if not exists prospects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text,
  organization text,
  city text,
  email text,
  phone text,
  linkedin_url text,
  whatsapp_ok boolean not null default false,       -- only true if THEY shared WhatsApp / asked to be contacted there
  sequence text not null default 'A',               -- A = principal, B = coordinator, C = school group
  current_step int not null default 0,              -- next step to send (0 = first)
  next_due date not null default current_date,
  status text not null default 'active'
    check (status in ('active','replied','finished','stopped','opted_out')),
  hook text,                                        -- one true, personal sentence about them
  chapter text,                                     -- chapter they care about (sequence B)
  notes text,
  lead_id uuid references leads(id) on delete set null,
  last_contacted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists prospects_due_idx on prospects (status, next_due);

drop trigger if exists prospects_touch on prospects;
create trigger prospects_touch before update on prospects for each row execute function touch_updated_at();

-- every message marked as sent
create table if not exists outreach_log (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references prospects(id) on delete cascade,
  sequence text,
  step int,
  channel text,
  sent_by text,
  sent_at timestamptz not null default now()
);
create index if not exists outreach_log_sent_idx on outreach_log (sent_at desc);

alter table prospects    enable row level security;
alter table outreach_log enable row level security;

-- (skipped once organisations exist: 022_organizations.sql owns the security rules from then on)
do $$
begin
  if to_regclass('public.organizations') is null then
    drop policy if exists "team access" on prospects;
    create policy "team access" on prospects for all to authenticated using (true) with check (true);
    drop policy if exists "team access" on outreach_log;
    create policy "team access" on outreach_log for all to authenticated using (true) with check (true);
  end if;
end $$;
