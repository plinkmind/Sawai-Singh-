-- Bring back deleted opportunities that have a way to reach them, so the bot can contact them.
-- Only ones the bot never wrote to, with a match at or above your minimum, and no passed deadline.
--
-- STEP 1 (read-only): what would come back.
with s as (select org_id, coalesce(autopilot_min_score, 50) as min from bot_settings where org_id = (select id from organizations where is_default))
select case when contact_email is not null then 'has email' else 'phone only' end as reach, count(*)
from opportunities o, s
where o.org_id = s.org_id and o.status = 'deleted' and o.bot_stage is null and o.match_score >= s.min
  and (o.contact_email is not null or coalesce(trim(o.contact_phone), '') <> '')
  and (o.deadline is null or o.deadline > now())
group by 1;

-- STEP 2: bring them back. Remove the two dashes on the next line, then run only that line.
-- update opportunities o set status = 'new' from (select org_id, coalesce(autopilot_min_score, 50) as min from bot_settings where org_id = (select id from organizations where is_default)) s where o.org_id = s.org_id and o.status = 'deleted' and o.bot_stage is null and o.match_score >= s.min and (o.contact_email is not null or coalesce(trim(o.contact_phone), '') <> '') and (o.deadline is null or o.deadline > now());
