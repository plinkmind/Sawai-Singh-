-- PlinkMind Sales — Facebook Messenger, Instagram DMs, WhatsApp and Google Calendar
-- Run AFTER 013: Supabase → SQL Editor → paste → Run

-- settings (tokens themselves are stored server-side in app_secrets, never in the browser)
-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

alter table bot_settings add column if not exists meta_verify_token text default encode(gen_random_bytes(12), 'hex');
alter table bot_settings add column if not exists meta_api_version text default 'v25.0';
alter table bot_settings add column if not exists wa_phone_number_id text;          -- WhatsApp → API Setup → Phone number ID
alter table bot_settings add column if not exists channels_on jsonb not null default '{"facebook": true, "instagram": true, "whatsapp": true}'::jsonb;
alter table bot_settings add column if not exists channel_seen jsonb not null default '{}'::jsonb; -- last message time per channel
alter table bot_settings add column if not exists has_secret jsonb not null default '{}'::jsonb;   -- which tokens are saved (true/false only)
alter table bot_settings add column if not exists google_calendar_id text;          -- e.g. you@gmail.com
update bot_settings set meta_verify_token = encode(gen_random_bytes(12), 'hex') where meta_verify_token is null;

-- conversations from the apps: who they are on that app
alter table conversations add column if not exists external_id text;   -- Messenger PSID / Instagram IGSID / WhatsApp number
alter table conversations add column if not exists display_name text;
create index if not exists conversations_external_idx on conversations (channel, external_id);

-- calls added to Google Calendar
alter table calls add column if not exists google_event_id text;
