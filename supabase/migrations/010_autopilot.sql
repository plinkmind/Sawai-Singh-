-- PlinkMind Sales — Autopilot: the AI sales bot contacts strong matches by email, talks with them,
-- books calls, and sorts each one into Leads or Waste.
-- Run AFTER 009: Supabase → SQL Editor → paste → Run

-- ───────────── Opportunities: what the bot is doing with each one ─────────────
-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

alter table opportunities drop constraint if exists opportunities_status_check;
alter table opportunities add constraint opportunities_status_check
  check (status in ('new', 'contacted', 'dismissed', 'waste'));

-- bot_stage: emailed (waiting for a reply) | talking | lead | waste | human (team must step in) | no_email
alter table opportunities add column if not exists bot_stage text;
alter table opportunities add column if not exists conversation_id uuid references conversations(id) on delete set null;
alter table opportunities add column if not exists followups int not null default 0;
alter table opportunities add column if not exists bot_last_at timestamptz;
alter table opportunities add column if not exists waste_reason text;
create index if not exists opportunities_bot_idx on opportunities (bot_stage, bot_last_at);

-- ───────────── Email conversations live in the same Inbox as website chats ─────────────
alter table conversations add column if not exists opportunity_id uuid references opportunities(id) on delete set null;
alter table conversations add column if not exists contact_email text;
alter table conversations add column if not exists email_token text;
alter table conversations add column if not exists email_subject text;
alter table conversations add column if not exists last_email_id text;
alter table conversations add column if not exists outcome text;   -- lead | waste | human
create unique index if not exists conversations_email_token_idx on conversations (email_token) where email_token is not null;
create index if not exists conversations_contact_idx on conversations (contact_email);

-- ───────────── Settings ─────────────
alter table bot_settings add column if not exists autopilot_on boolean not null default false;
alter table bot_settings add column if not exists autopilot_min_score int not null default 50;
alter table bot_settings add column if not exists autopilot_daily_limit int not null default 20;
alter table bot_settings add column if not exists followup_days int not null default 3;
alter table bot_settings add column if not exists max_followups int not null default 1;
alter table bot_settings add column if not exists autopilot_test_email text;      -- test mode: every bot email goes here instead
alter table bot_settings add column if not exists bot_signature text default 'PlinkMind Sales Assistant';
alter table bot_settings add column if not exists ai_base_url text;               -- e.g. https://xxxx.trycloudflare.com/v1 (Ollama)
alter table bot_settings add column if not exists ai_model text;                  -- e.g. llama3.1:8b
alter table bot_settings add column if not exists ai_has_key boolean not null default false;
alter table bot_settings add column if not exists reply_domain text;              -- e.g. reply.plinkmind.world
alter table bot_settings add column if not exists inbound_connected boolean not null default false;

-- ───────────── Server-only secrets (AI key). No policies = the browser can never read them ─────────────
create table if not exists app_secrets (
  name text primary key,
  secret text not null,
  updated_at timestamptz not null default now()
);
alter table app_secrets enable row level security;
do $$
begin
  begin revoke all on app_secrets from anon; exception when others then null; end;
  begin revoke all on app_secrets from authenticated; exception when others then null; end;
end $$;

-- live updates for the Opportunities page
do $$
begin
  begin alter publication supabase_realtime add table opportunities; exception when others then null; end;
end $$;
