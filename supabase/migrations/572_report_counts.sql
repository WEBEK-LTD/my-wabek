-- 572: Replies and waiting customers of the reports, counted in the database.
--
-- 1. report_reply_stats(): the sales report read every message of the period, 1,000 at a
--    time and at most 80,000, oldest first: slow on busy accounts, and without the last
--    days on the busiest. One row per person now, and one with member_id NULL for the team:
--      messages_sent   replies the person typed (same rule as writtenBy(), lib/ai-review-core.ts)
--      conversations   different customers of those replies
--      replies         questions the person answered within 24 hours; a question starts with
--                      the first message after the last reply
--      avg_minutes, median_minutes  from the question to that answer
--      unanswered      (team) questions of the period without an answer, or with one after more
--                      than 24 hours. An automatic answer ends a question and counts for nobody.
--    p_members / p_branches: only conversations with the customers those people wrote to / of
--    those branches. The day before the period is read too, so that a reply early in the
--    period finds its question.
-- 2. report_typed_replies(): typed replies and their customers per person (member_id NULL =
--    everyone) in several periods at once, for sales goals and the leaderboard.
-- 3. conversations_waiting(): open conversations whose last message is from the customer,
--    per assignee. "My day", the brief and the weekly report read the newest 1,000 messages of
--    300 customers and so missed those who waited longest; and they looked at the customer's
--    last message on any number instead of the conversation's own.
--
-- Additive and idempotent.

CREATE OR REPLACE FUNCTION public.report_reply_stats(p_user uuid, p_from timestamptz, p_to timestamptz, p_members uuid[] DEFAULT NULL, p_branches uuid[] DEFAULT NULL)
RETURNS TABLE (
  member_id      text,
  messages_sent  bigint,
  conversations  bigint,
  replies        bigint,
  avg_minutes    double precision,
  median_minutes double precision,
  unanswered     bigint
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH read AS MATERIALIZED (
    SELECT m.id, m.contact_id, m.direction, m.created_at,
           CASE WHEN m.direction = 'outbound'
                 AND (m.meta->>'source' = 'live_chat' OR (m.meta->>'source' = 'support_reply' AND m.meta->>'automated' = 'false'))
                THEN NULLIF(m.meta->>'sent_by', '') END AS who
      FROM messages m
     WHERE m.user_id = p_user AND m.contact_id IS NOT NULL
       AND m.created_at >= p_from - interval '1 day' AND m.created_at < p_to
       AND (p_branches IS NULL OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = m.contact_id AND c.branch_id = ANY (p_branches)))
  ),
  msgs AS (
    SELECT r.* FROM read r
     WHERE p_members IS NULL OR r.contact_id IN (SELECT x.contact_id FROM read x WHERE x.who = ANY (p_members::text[]))
  ),
  -- Everything up to and including an outbound message is one turn.
  turns AS (
    SELECT m.contact_id, m.direction, m.created_at, m.who,
           count(*) FILTER (WHERE m.direction = 'outbound') OVER w - (m.direction = 'outbound')::int AS turn
      FROM msgs m
    WINDOW w AS (PARTITION BY m.contact_id ORDER BY m.created_at, m.id ROWS UNBOUNDED PRECEDING)
  ),
  asked AS (
    SELECT min(t.created_at) FILTER (WHERE t.direction = 'inbound') AS asked_at,
           max(t.created_at) FILTER (WHERE t.direction = 'outbound') AS answered_at,
           max(t.who) AS who
      FROM turns t GROUP BY t.contact_id, t.turn
  ),
  judged AS (
    SELECT a.who, a.answered_at,
           CASE WHEN a.who IS NOT NULL AND a.answered_at - a.asked_at <= interval '24 hours'
                THEN (extract(epoch FROM a.answered_at - a.asked_at) / 60)::double precision END AS minutes
      FROM asked a WHERE a.asked_at >= p_from AND a.asked_at < p_to
  ),
  answers AS (
    SELECT j.who, count(*) AS n, avg(j.minutes) AS mean, percentile_cont(0.5) WITHIN GROUP (ORDER BY j.minutes) AS middle
      FROM judged j WHERE j.minutes IS NOT NULL GROUP BY GROUPING SETS ((j.who), ())
  ),
  sent AS (
    SELECT m.who, count(*) AS n, count(DISTINCT m.contact_id) AS chats
      FROM msgs m WHERE m.who IS NOT NULL AND m.created_at >= p_from GROUP BY GROUPING SETS ((m.who), ())
  )
  SELECT COALESCE(s.who, a.who), COALESCE(s.n, 0), COALESCE(s.chats, 0), COALESCE(a.n, 0),
         round(a.mean::numeric, 1)::double precision, round(a.middle::numeric, 1)::double precision,
         CASE WHEN COALESCE(s.who, a.who) IS NULL
              THEN (SELECT count(*) FROM judged j WHERE j.minutes IS NULL AND (j.answered_at IS NULL OR j.who IS NOT NULL)) END
    FROM sent s FULL JOIN answers a ON COALESCE(a.who, '') = COALESCE(s.who, '');
$$;

CREATE OR REPLACE FUNCTION public.report_typed_replies(p_user uuid, p_from timestamptz[], p_to timestamptz[])
RETURNS TABLE (period integer, member_id text, messages bigint, conversations bigint)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH typed AS MATERIALIZED (
    SELECT m.meta->>'sent_by' AS who, m.contact_id, m.created_at
      FROM messages m
     WHERE m.user_id = p_user AND m.direction = 'outbound'
       AND m.created_at >= (SELECT min(f) FROM unnest(p_from) f) AND m.created_at < (SELECT max(t) FROM unnest(p_to) t)
       AND (m.meta->>'sent_by') <> ''
       AND (m.meta->>'source' = 'live_chat' OR (m.meta->>'source' = 'support_reply' AND m.meta->>'automated' = 'false'))
  )
  SELECT p.n::integer, t.who, count(*), count(DISTINCT t.contact_id)
    FROM unnest(p_from, p_to) WITH ORDINALITY AS p(f, t, n)
    JOIN typed t ON t.created_at >= p.f AND t.created_at < p.t
   GROUP BY GROUPING SETS ((p.n, t.who), (p.n));
$$;

CREATE OR REPLACE FUNCTION public.conversations_waiting(p_owner uuid, p_since timestamptz, p_before timestamptz)
RETURNS TABLE (assigned_to uuid, waiting bigint)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH open_chats AS (
    SELECT c.contact_id, c.assigned_to,
           COALESCE(c.instance_id, c.former_instance_id) AS number, COALESCE(c.channel_account_id, c.former_channel_account_id) AS account
      FROM conversation_assignments c
     WHERE c.owner_id = p_owner AND c.status IN ('open', 'pending')
  )
  SELECT c.assigned_to, count(*)
    FROM open_chats c
    CROSS JOIN LATERAL (
      SELECT m.direction, m.created_at
        FROM messages m
       WHERE m.user_id = p_owner AND m.contact_id = c.contact_id AND m.created_at >= p_since
         -- A conversation from before its number was stored stands for all messages of the customer.
         AND ((c.number IS NULL AND c.account IS NULL)
              OR (COALESCE(m.instance_id, m.former_instance_id) IS NOT DISTINCT FROM c.number
                  AND m.channel_account_id IS NOT DISTINCT FROM c.account))
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT 1
    ) last
   WHERE last.direction = 'inbound' AND last.created_at <= p_before
     AND (c.number IS NOT NULL OR c.account IS NOT NULL
          OR NOT EXISTS (SELECT 1 FROM open_chats o WHERE o.contact_id = c.contact_id AND (o.number IS NOT NULL OR o.account IS NOT NULL)))
   GROUP BY c.assigned_to;
$$;

REVOKE ALL ON FUNCTION public.report_reply_stats(uuid, timestamptz, timestamptz, uuid[], uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.report_typed_replies(uuid, timestamptz[], timestamptz[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.conversations_waiting(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_reply_stats(uuid, timestamptz, timestamptz, uuid[], uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.report_typed_replies(uuid, timestamptz[], timestamptz[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.conversations_waiting(uuid, timestamptz, timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
