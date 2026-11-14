-- PlinkMind Sales — built-in chatbot (no paid AI)
-- Run AFTER 001_init.sql: Supabase → SQL Editor → paste → Run

-- where the bot is in the conversation (menu, asking name, booking demo…)
-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

alter table conversations add column if not exists bot_state jsonb not null default '{}'::jsonb;

-- quick-reply buttons shown under a bot message
alter table messages add column if not exists meta jsonb;

-- starter FAQs — CHECK AND EDIT these in "Bot knowledge" so they match how PlinkMind really works
insert into faqs (question, answer)
select * from (values
  ('Can I see a demo before buying?',
   'Yes, we can show you a live demo so you can experience the solution before deciding. Tap "Book a demo" and we will schedule it.'),
  ('Which cities or locations do you serve?',
   'Please share your city and our team will confirm how we can deliver for your location.'),
  ('How long does a project take?',
   'It depends on the scope of your project. Our team will share a timeline along with your quote.'),
  ('Do I need to buy VR headsets?',
   'It depends on the experience: some run on mobile phones and web browsers, while full VR needs a headset. Our team will advise what suits your use.')
) as v(question, answer)
where not exists (select 1 from faqs);
