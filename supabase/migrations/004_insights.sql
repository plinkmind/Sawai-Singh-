-- PlinkMind Sales — Insights & optimisation (Phase 4)
-- Run AFTER 001–003: Supabase → SQL Editor → paste → Run

-- one row per visitor per page per 30 minutes (written by the chat function)
-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

create table if not exists page_views (
  id bigint generated always as identity primary key,
  visitor_id text not null,
  path text not null,
  ref text,          -- tracking ref, e.g. seq-a, community, dm
  variant text,      -- A/B headline variant shown on /schools (a, b, c)
  created_at timestamptz not null default now()
);
create index if not exists page_views_created_idx on page_views (created_at);
create index if not exists page_views_visitor_idx on page_views (visitor_id, path, created_at desc);

-- the weekly review checklist and "one change for next week"
create table if not exists weekly_reviews (
  week_start date primary key,
  checks jsonb not null default '{}'::jsonb,
  change_next_week text,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table page_views     enable row level security;
alter table weekly_reviews enable row level security;

-- (skipped once organisations exist: 022_organizations.sql owns the security rules from then on)
do $$
begin
  if to_regclass('public.organizations') is null then
    drop policy if exists "team read" on page_views;
    create policy "team read" on page_views for select to authenticated using (true);
    drop policy if exists "team access" on weekly_reviews;
    create policy "team access" on weekly_reviews for all to authenticated using (true) with check (true);
  end if;
end $$;

-- All the numbers for the Insights page in one call: insights(since)
create or replace function public.insights(since timestamptz)
returns jsonb
language sql
stable
as $$
with views as (
  select visitor_id,
         (array_agg(ref order by created_at) filter (where ref is not null))[1] as ref,
         (array_agg(variant order by created_at) filter (where variant is not null))[1] as variant
  from page_views
  where created_at >= since
  group by visitor_id
),
conv_base as (
  select c.visitor_id, c.lead_id, c.created_at,
         case when c.page_url ~ '^[A-Za-z0-9_-]{2,40}$' then c.page_url
              else substring(c.page_url from '[?&]ref=([A-Za-z0-9_-]+)') end as ref,
         exists (select 1 from messages m
                 where m.conversation_id = c.id and m.role = 'visitor' and m.content not like '[Form]%') as chatted
  from conversations c
  where c.created_at >= since
),
convs as (
  select visitor_id,
         bool_or(chatted) as chatted,
         (array_agg(lead_id order by created_at) filter (where lead_id is not null))[1] as lead_id,
         (array_agg(ref order by created_at) filter (where ref is not null))[1] as ref
  from conv_base
  group by visitor_id
),
people as (
  select coalesce(v.ref, c.ref, 'direct') as ref,
         v.variant,
         coalesce(c.chatted, false) as chatted,
         l.id as lead_id, l.stage, l.notes
  from views v
  full outer join convs c on c.visitor_id = v.visitor_id
  left join leads l on l.id = c.lead_id
),
flags as (
  select ref, variant,
         (case when chatted then 1 else 0 end) as chat,
         (case when notes ilike '%Downloaded the%' then 1 else 0 end) as toolkit,
         (case when lead_id is not null then 1 else 0 end) as lead,
         (case when stage in ('demo_booked','proposal','won') then 1 else 0 end) as demo,
         (case when stage = 'won' then 1 else 0 end) as won
  from people
)
select jsonb_build_object(
  'totals', (select jsonb_build_object(
      'visitors', count(*),
      'chats', coalesce(sum(chat), 0),
      'toolkit', coalesce(sum(toolkit), 0),
      'leads', coalesce(sum(lead), 0),
      'demos', coalesce(sum(demo), 0),
      'won', coalesce(sum(won), 0)) from flags),
  'by_ref', coalesce((select jsonb_agg(to_jsonb(x) order by x.visitors desc) from (
      select ref, count(*) as visitors, sum(chat) as chats, sum(toolkit) as toolkit,
             sum(lead) as leads, sum(demo) as demos, sum(won) as won
      from flags group by ref) x), '[]'::jsonb),
  'by_variant', coalesce((select jsonb_agg(to_jsonb(x) order by x.variant) from (
      select variant, count(*) as visitors, sum(chat) as chats, sum(toolkit) as toolkit,
             sum(lead) as leads, sum(demo) as demos
      from flags where variant is not null group by variant) x), '[]'::jsonb),
  'outreach', coalesce((select jsonb_agg(to_jsonb(x) order by x.sequence) from (
      select s.sequence,
             (select count(*) from outreach_log o where o.sequence = s.sequence and o.sent_at >= since) as sent,
             (select count(distinct o.prospect_id) from outreach_log o where o.sequence = s.sequence and o.sent_at >= since) as contacted,
             (select count(*) from prospects p where p.sequence = s.sequence and p.status = 'replied' and p.updated_at >= since) as replied,
             (select count(*) from prospects p where p.sequence = s.sequence and p.status = 'opted_out' and p.updated_at >= since) as opted_out
      from (values ('A'), ('B'), ('C')) as s(sequence)) x), '[]'::jsonb),
  'leads_by_source', coalesce((select jsonb_agg(to_jsonb(x) order by x.leads desc) from (
      select coalesce(source, 'unknown') as source, count(*) as leads,
             count(*) filter (where stage in ('demo_booked','proposal','won')) as demos,
             count(*) filter (where stage = 'won') as won,
             coalesce(sum(deal_value) filter (where stage = 'won'), 0) as won_value
      from leads where created_at >= since group by 1) x), '[]'::jsonb)
);
$$;

grant execute on function public.insights(timestamptz) to authenticated;
