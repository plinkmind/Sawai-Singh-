-- PlinkMind Sales — more client sources: Serper (Google Maps without a card), Apollo.io decision makers, imported lists
-- Run AFTER 016: Supabase → SQL Editor → paste → Run

alter table prospect_searches add column if not exists provider text not null default 'google';  -- google | serper | apollo
alter table prospect_searches add column if not exists titles text;      -- Apollo: job titles, e.g. Principal, Director, Administrator
alter table prospect_searches add column if not exists keywords text;    -- Apollo: words about the organisation, e.g. school, hospital
alter table prospect_searches alter column query drop not null;

-- the person to write to (Apollo / imported lists)
alter table opportunities add column if not exists contact_name text;
alter table opportunities add column if not exists contact_title text;

-- Apollo.io credits used this month (each revealed email uses credits)
alter table bot_settings add column if not exists apollo_credit_limit int not null default 50;
alter table bot_settings add column if not exists apollo_used jsonb not null default '{}'::jsonb;
