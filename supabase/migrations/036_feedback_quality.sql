-- 036: client feedback to the owner, and only important opportunities.
--
--   • feedback: every user of every company can send feedback from the top bar. It reaches the owner
--     of PlinkMind Sales (alert + email) and is answered on Settings → Feedback. A company sees only
--     its own feedback and the answers; writing goes through the notify function, which checks the sender.
--   • Opportunity Finder: the minimum match goes from 35 to 55, and opportunities saved under the old,
--     loose rules that show no sign of anyone wanting to buy are moved to "Not relevant" (nothing is
--     deleted: select them there and move them back if you want them).
--
-- Run AFTER 035. Safe to run again.

create table if not exists feedback (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  user_id    uuid,
  email      text,
  name       text,
  kind       text not null default 'idea' check (kind in ('idea', 'problem', 'praise', 'question')),
  message    text not null check (char_length(message) between 3 and 4000),
  page       text,
  rating     int check (rating between 1 and 5),
  status     text not null default 'new' check (status in ('new', 'seen', 'planned', 'done')),
  reply      text,
  replied_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists feedback_org_idx on feedback (org_id, created_at desc);
create index if not exists feedback_status_idx on feedback (status, created_at desc);

alter table feedback enable row level security;
drop policy if exists "own company reads" on feedback;
create policy "own company reads" on feedback for select to authenticated using (org_id = (select current_org_id()));
-- no insert/update/delete policy: only the notify function (service role) writes

-- ───────────── Only important opportunities ─────────────
alter table bot_settings alter column finder_min_score set default 55;
update bot_settings set finder_min_score = 55 where finder_min_score is null or finder_min_score <= 35;

-- one-time tidy of what the old rules saved: still new, nobody working on it, the AI never called it
-- a good fit, and either no buying signal at all or a weak match
update opportunities
   set status = 'dismissed',
       ai_reason = coalesce(ai_reason, 'Moved by the stricter rules (2.5): no clear sign that they want to buy')
 where status = 'new'
   and kind = 'requirement'
   and lead_id is null
   and bot_stage is null
   and coalesce(ai_fit, '') <> 'yes'
   and (intent is null or match_score < 55);

-- ───────────── New companies start with their own details, not PlinkMind's ─────────────
-- The first version's defaults described PlinkMind (website, "about", the chatbot's greeting). Every
-- customer company created since got them: its chatbot greeted visitors with "Welcome to PlinkMind…".
alter table bot_settings alter column company_name set default 'My company';
alter table bot_settings alter column about drop default;
alter table bot_settings alter column greeting set default 'Hi! 👋 How can I help you today?';
alter table bot_settings alter column website drop default;
alter table bot_settings alter column sender_name drop default;
alter table bot_settings alter column bot_signature drop default;
do $$
begin
  if exists (select 1 from information_schema.columns where table_name = 'bot_settings' and column_name = 'website_url') then
    alter table bot_settings alter column website_url drop default;
    update bot_settings b set website_url = null
      from organizations o where o.id = b.org_id and not o.is_default and b.website_url = 'https://plinkmind.world';
  end if;
end $$;

-- customer companies that still have PlinkMind's text (the owner's own company keeps it)
update bot_settings b set about = null
  from organizations o
 where o.id = b.org_id and not o.is_default
   and b.about = 'PlinkMind builds immersive AR, VR and XR solutions for marketing, education, real estate, healthcare and drone-based services.';
update bot_settings b set greeting = 'Hi! 👋 Welcome to ' || b.company_name || '. How can I help you today?'
  from organizations o
 where o.id = b.org_id and not o.is_default and b.greeting like 'Hi! 👋 Welcome to PlinkMind.%';
update bot_settings b set website = null
  from organizations o
 where o.id = b.org_id and not o.is_default and b.website = 'https://plinkmind.world';
