-- 021: Email performance — how the sales emails do, step by step.
-- Run BEFORE redeploying the autopilot and notify functions (they now save
-- which step each email was; without this column they still work, without the step).
-- Safe to run again.

-- Once organisations exist (022_organizations.sql) this file must not run again:
-- it would put back rules written for a single company. Nothing is changed.
do $$
begin
  if to_regclass('public.organizations') is not null then
    raise exception 'This file is for installs before organisations. It was skipped, nothing changed. Run 022_organizations.sql (or later files) instead.';
  end if;
end $$;

alter table email_log add column if not exists step text;   -- first | followup | reply | manual
create index if not exists email_log_perf_idx on email_log (kind, created_at desc);
create index if not exists email_log_opp_idx on email_log (opportunity_id, created_at);

-- One report for the Email performance page.
--   email_performance('2026-10-01')  →  { totals, by_step, by_offering, by_kind, daily, subjects, tracking }
-- Only sales emails count (autopilot + sent from Opportunities); alerts and tests don't.
-- Emails sent before this update have no step: the first one to each
-- opportunity counts as "first", later ones as "followup".
create or replace function email_performance(since timestamptz)
returns json
language sql stable security invoker as $$
with all_sales as (
  select e.*,
         coalesce(e.step,
           case when row_number() over (partition by e.opportunity_id order by e.created_at) = 1
                then 'first' else 'followup' end) as step_eff
    from email_log e
   where e.kind in ('autopilot', 'opportunity')
),
sent as (
  select s.*, o.offering_id, o.kind as opp_kind, o.conversation_id as opp_conv
    from all_sales s
    left join opportunities o on o.id = s.opportunity_id
   where s.created_at >= since
),
-- opportunities that got their first email in the period
contacted as (
  select distinct on (opportunity_id) opportunity_id, offering_id, opp_kind, created_at as first_at, opp_conv
    from sent
   where step_eff = 'first' and opportunity_id is not null
   order by opportunity_id, created_at
),
convs as (
  select c.opportunity_id, c.id
    from conversations c
   where c.opportunity_id in (select opportunity_id from contacted)
  union
  select opportunity_id, opp_conv from contacted where opp_conv is not null
),
outcome as (
  select k.opportunity_id, k.offering_id, k.opp_kind,
         exists (select 1 from sent x where x.opportunity_id = k.opportunity_id and x.opened_at is not null) as opened,
         exists (select 1 from messages m join convs v on v.id = m.conversation_id
                  where v.opportunity_id = k.opportunity_id and m.role = 'visitor' and m.created_at > k.first_at) as replied,
         exists (select 1 from calls c join convs v on v.id = c.conversation_id
                  where v.opportunity_id = k.opportunity_id and c.status <> 'cancelled') as booked,
         exists (select 1 from sent x where x.opportunity_id = k.opportunity_id and x.bounced) as bounced
    from contacted k
)
select json_build_object(
  'totals', (select json_build_object(
      'sent',      count(*),
      'opened',    count(*) filter (where opened_at is not null),
      'clicked',   count(*) filter (where clicked_at is not null),
      'bounced',   count(*) filter (where bounced),
      'contacted', (select count(*) from outcome),
      'reached_opened', (select count(*) from outcome where opened),
      'replied',   (select count(*) from outcome where replied),
      'booked',    (select count(*) from outcome where booked),
      'by_team',   count(*) filter (where sent_by is not null and sent_by <> 'autopilot')
    ) from sent),
  'by_step', (select coalesce(json_agg(r order by r.ord), '[]'::json) from (
      select step_eff as step,
             case step_eff when 'first' then 1 when 'followup' then 2 when 'reply' then 3 else 4 end as ord,
             count(*) as sent,
             count(*) filter (where opened_at is not null) as opened,
             count(*) filter (where clicked_at is not null) as clicked,
             count(*) filter (where bounced) as bounced
        from sent group by step_eff) r),
  'by_offering', (select coalesce(json_agg(r order by r.contacted desc), '[]'::json) from (
      select coalesce(f.name, 'No offering') as offering,
             count(*) as contacted,
             count(*) filter (where u.opened) as opened,
             count(*) filter (where u.replied) as replied,
             count(*) filter (where u.booked) as booked
        from outcome u left join offerings f on f.id = u.offering_id
       group by coalesce(f.name, 'No offering')) r),
  'by_kind', (select coalesce(json_agg(r), '[]'::json) from (
      select coalesce(opp_kind, 'requirement') as kind,
             count(*) as contacted,
             count(*) filter (where opened) as opened,
             count(*) filter (where replied) as replied,
             count(*) filter (where booked) as booked
        from outcome group by coalesce(opp_kind, 'requirement')) r),
  'daily', (select coalesce(json_agg(r order by r.day), '[]'::json) from (
      select (created_at at time zone 'Asia/Kolkata')::date as day,
             count(*) as sent,
             count(*) filter (where opened_at is not null) as opened
        from sent group by 1) r),
  'subjects', (select coalesce(json_agg(r), '[]'::json) from (
      select subject, count(*) as sent,
             count(*) filter (where opened_at is not null) as opened,
             round(100.0 * count(*) filter (where opened_at is not null) / count(*)) as open_rate
        from sent
       where step_eff = 'first' and subject is not null
       group by subject having count(*) >= 3
       order by open_rate desc, sent desc
       limit 8) r),
  'tracking', coalesce((select tracking_connected from bot_settings where id = 1), false)
);
$$;

grant execute on function email_performance(timestamptz) to authenticated;
