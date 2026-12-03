-- 034: more ways to reach clients.
--
--   • WhatsApp outreach: an approved template to phone-only opportunities, and to email
--     contacts who never replied. Their reply goes to the WhatsApp bot (already built).
--   • Re-engage: one fresh email to old non-replies after N days (0 = off).
--   • Hot alert: tell the team the moment a client opens the bot's email.
--
-- Run AFTER 033. Safe to run again.

alter table bot_settings add column if not exists wa_outreach_on boolean not null default false;
alter table bot_settings add column if not exists wa_outreach_template text;          -- approved template, body uses {{1}} name and {{2}} topic
alter table bot_settings add column if not exists wa_outreach_lang text not null default 'en';
alter table bot_settings add column if not exists wa_daily_limit int not null default 20;
alter table bot_settings add column if not exists reengage_days int not null default 45;
alter table bot_settings add column if not exists hot_alerts boolean not null default true;

alter table opportunities add column if not exists wa_sent_at timestamptz;
alter table opportunities add column if not exists reengaged_at timestamptz;
create index if not exists opportunities_waste_reengage_idx on opportunities (bot_stage, reengaged_at, bot_last_at) where bot_stage = 'waste';
