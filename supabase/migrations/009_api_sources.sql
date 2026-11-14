-- PlinkMind Sales — API sources (connect any platform's API with your own API key)
-- Run AFTER 008: Supabase → SQL Editor → paste → Run

-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

alter table opportunity_sources drop constraint if exists opportunity_sources_kind_check;
alter table opportunity_sources add constraint opportunity_sources_kind_check check (kind in ('rss', 'freelancer', 'webpage', 'api'));

-- how to call the API: method, where the key goes, where the list is, which fields mean what
alter table opportunity_sources add column if not exists api jsonb not null default '{}'::jsonb;

-- API keys live here. No policies = nobody can read them from the browser;
-- only the finder (server side) can use them. The app only shows "key saved".
create table if not exists source_secrets (
  source_id uuid primary key references opportunity_sources(id) on delete cascade,
  secret text not null,
  updated_at timestamptz not null default now()
);
alter table source_secrets enable row level security;
do $$
begin
  begin revoke all on source_secrets from anon; exception when others then null; end;
  begin revoke all on source_secrets from authenticated; exception when others then null; end;
end $$;
