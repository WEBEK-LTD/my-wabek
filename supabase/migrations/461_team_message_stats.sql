-- 461: Team performance (Team → Performance, home page) counted in the database.
--
-- The API read the messages of the period itself, but gets at most 1,000 rows per
-- request, so busy accounts saw the figures of an arbitrary part of them.
--
-- team_message_stats(): one row per person who wrote to customers since p_since.
--   messages              replies they typed in the inbox or on a ticket; a status text or
--                         a payment link they sent with a click is not one (same rule:
--                         writtenBy(), lib/ai-review-core.ts)
--   conversations         different customers of those replies
--   inbound               messages of those customers in the period
--   avg_response_minutes  from each of them to the person's next reply within 24 hours
-- p_member: only this person. Additive and idempotent.

CREATE OR REPLACE FUNCTION public.team_message_stats(p_owner uuid, p_since timestamptz, p_member uuid DEFAULT NULL)
RETURNS TABLE (
  member_id            text,
  messages             bigint,
  conversations        bigint,
  inbound              bigint,
  avg_response_minutes double precision,
  last_active          timestamptz
)
LANGUAGE plpgsql
STABLE
SET search_path = public
SET plan_cache_mode = force_custom_plan
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH replies AS MATERIALIZED (
    SELECT m.meta->>'sent_by' AS who, m.contact_id, m.created_at
      FROM messages m
     WHERE m.user_id = p_owner AND m.direction = 'outbound' AND m.created_at >= p_since
       AND (m.meta->>'sent_by') IS NOT NULL
       AND (m.meta->>'source' = 'live_chat'
            OR (m.meta->>'source' = 'support_reply' AND m.meta->>'automated' = 'false'))
       AND (p_member IS NULL OR m.meta->>'sent_by' = p_member::text)
  ),
  chats AS (SELECT DISTINCT r.who, r.contact_id FROM replies r WHERE r.contact_id IS NOT NULL),
  events AS (
    SELECT c.who, c.contact_id, i.created_at, NULL::timestamptz AS reply_at
      FROM chats c
      JOIN messages i ON i.user_id = p_owner AND i.contact_id = c.contact_id AND i.direction = 'inbound' AND i.created_at >= p_since
    UNION ALL
    SELECT r.who, r.contact_id, r.created_at, r.created_at FROM replies r WHERE r.contact_id IS NOT NULL
  ),
  -- From the newest back: the smallest reply time so far is the next reply.
  waited AS (
    SELECT e.who, e.reply_at,
           min(e.reply_at) OVER (PARTITION BY e.who, e.contact_id ORDER BY e.created_at DESC, e.reply_at NULLS FIRST ROWS UNBOUNDED PRECEDING) - e.created_at AS wait
      FROM events e
  ),
  asked AS (
    SELECT w.who, count(*) AS inbound,
           (avg(extract(epoch FROM w.wait)) FILTER (WHERE w.wait < interval '24 hours') / 60)::double precision AS minutes
      FROM waited w WHERE w.reply_at IS NULL GROUP BY w.who
  )
  SELECT r.who, count(*), count(DISTINCT r.contact_id), COALESCE(a.inbound, 0), a.minutes, max(r.created_at)
    FROM replies r LEFT JOIN asked a ON a.who = r.who
   GROUP BY r.who, a.inbound, a.minutes;
END
$$;

REVOKE ALL ON FUNCTION public.team_message_stats(uuid, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.team_message_stats(uuid, timestamptz, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
