-- 395: AI quality reviews (Team → AI reviews) — review the replies that are
-- really waiting. Additive and idempotent: safe to run more than once.
--
-- Before, a conversation was picked by conversation_assignments.review_status /
-- last_activity, which only inbound WhatsApp messages update. Replies sent after
-- the customer's last message were never reviewed, a chat with one question and
-- one answer was marked "reviewed" without a review, and chats on the other
-- channels were reviewed once at most.
--
-- Now "waiting" comes from the messages themselves: a contact with a reply written
-- by the owner or a team member that is newer than the end of the contact's last
-- COMPLETED review. The two columns above stay in place but nothing reads them any
-- more.
--
-- The replies are found with idx_messages_user_out_source_created (migration 376).

-- A review that failed is retried in the same row, so review numbers have no gaps.
ALTER TABLE public.ai_reviews
  ADD COLUMN IF NOT EXISTS attempts        smallint NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS calls           smallint NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS calls_on_demand smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS error           text;

COMMENT ON COLUMN public.ai_reviews.attempts        IS 'Times this review was attempted (an outage of the AI provider does not count).';
COMMENT ON COLUMN public.ai_reviews.calls           IS 'Model calls on the UTC day of created_at (the last attempt), for the daily limit.';
COMMENT ON COLUMN public.ai_reviews.calls_on_demand IS 'Those of the calls that "Review new chats" made, not the hourly run.';
COMMENT ON COLUMN public.ai_reviews.error           IS 'Why the last attempt failed (null once completed).';

CREATE INDEX IF NOT EXISTS idx_ai_review_items_review
  ON public.ai_review_items (review_id);

-- Chats with unreviewed replies.
--   p_owner         one account, or NULL for every active account
--   p_since         ignore replies older than this
--   p_quiet_before  only chats without a message from a person after this moment
--                   (or waiting for a day more than that: a chat that never goes
--                   quiet is still reviewed). NULL = do not wait.
--   p_max_failures  skip chats whose review failed this many times, for 24 hours.
--                   NULL = never skip.
--   p_waiting_since only chats with an unreviewed reply older than this moment.
--                   NULL = any.
-- One account: newest first. Every account: one chat per account at a time, so a
-- busy account cannot hold up the others.
-- `retry_id` / `attempts`: the failed review to run again, if any, and `calls_today`
-- (`on_demand_today`) how often the model was already asked for it today (with
-- "Review new chats"). `total`: the count before p_limit; `untried`: those of them
-- that did not fail in the last 24 hours.
-- plpgsql with force_custom_plan, because the plan has to know p_owner: with a
-- generic plan one account's count reads the messages of every account.
CREATE OR REPLACE FUNCTION public.ai_review_pending(
  p_owner         uuid        DEFAULT NULL,
  p_since         timestamptz DEFAULT now() - interval '60 days',
  p_quiet_before  timestamptz DEFAULT NULL,
  p_max_failures  integer     DEFAULT NULL,
  p_limit         integer     DEFAULT 9,
  p_waiting_since timestamptz DEFAULT NULL
)
RETURNS TABLE (
  owner_id        uuid,
  contact_id      uuid,
  first_reply_at  timestamptz,
  last_reply_at   timestamptz,
  reply_count     integer,
  reviewed_to     timestamptz,
  next_version    integer,
  retry_id        uuid,
  attempts        integer,
  calls_today     integer,
  on_demand_today integer,
  total           bigint,
  untried         bigint
)
LANGUAGE plpgsql
STABLE
SET search_path = public
SET plan_cache_mode = force_custom_plan
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH done AS (
    SELECT r.owner_id, r.contact_id,
           max(r.message_range_end) AS reviewed_to,
           max(r.review_version)    AS version
      FROM ai_reviews r
     WHERE r.status = 'completed'
       AND r.contact_id IS NOT NULL
       AND (p_owner IS NULL OR r.owner_id = p_owner)
     GROUP BY r.owner_id, r.contact_id
  ),
  -- The newest review that did not complete: running, or failed.
  unfinished AS (
    SELECT DISTINCT ON (r.owner_id, r.contact_id)
           r.owner_id, r.contact_id, r.id, r.review_version AS version, r.status, r.attempts, r.calls, r.calls_on_demand, r.created_at
      FROM ai_reviews r
     WHERE r.status <> 'completed'
       AND r.contact_id IS NOT NULL
       AND (p_owner IS NULL OR r.owner_id = p_owner)
     ORDER BY r.owner_id, r.contact_id, r.review_version DESC
  ),
  waiting AS (
    SELECT m.user_id AS owner_id, m.contact_id,
           min(m.created_at) AS first_reply_at,
           max(m.created_at) AS last_reply_at,
           count(*)::integer AS reply_count,
           d.reviewed_to,
           COALESCE(d.version, 0) AS done_version
      FROM messages m
      JOIN users u ON u.id::text = m.meta->>'sent_by'
                  AND (u.id = m.user_id OR u.sub_account_of = m.user_id)
      JOIN users o ON o.id = m.user_id
      LEFT JOIN done d ON d.owner_id = m.user_id AND d.contact_id = m.contact_id
     WHERE m.direction = 'outbound'
       AND (m.meta->>'sent_by') IS NOT NULL
       -- Written by that person: an inbox or ticket reply, not a status text or a
       -- payment link they sent with a click (same rule: writtenBy(), lib/ai-review-core.ts)
       AND (m.meta->>'source' = 'live_chat'
            OR (m.meta->>'source' = 'support_reply' AND m.meta->>'automated' = 'false'))
       AND m.contact_id IS NOT NULL
       AND m.status IS DISTINCT FROM 'failed'
       AND m.created_at >= p_since
       AND (p_owner IS NULL OR m.user_id = p_owner)
       AND (p_owner IS NOT NULL OR o.is_active IS DISTINCT FROM false)
       AND (d.reviewed_to IS NULL OR m.created_at > d.reviewed_to)
     GROUP BY m.user_id, m.contact_id, d.reviewed_to, d.version
    HAVING p_waiting_since IS NULL OR min(m.created_at) < p_waiting_since
  ),
  ready AS (
    SELECT w.*,
           CASE WHEN f.version > w.done_version THEN f.version ELSE w.done_version + 1 END AS next_version,
           CASE WHEN f.version > w.done_version THEN f.id END AS retry_id,
           CASE WHEN f.version > w.done_version THEN f.attempts::integer ELSE 0 END AS attempts,
           CASE WHEN f.version > w.done_version AND f.created_at >= date_trunc('day', now(), 'UTC')
                THEN f.calls::integer ELSE 0 END AS calls_today,
           CASE WHEN f.version > w.done_version AND f.created_at >= date_trunc('day', now(), 'UTC')
                THEN f.calls_on_demand::integer ELSE 0 END AS on_demand_today,
           -- failed in the last 24 hours: after the others, longest ago first
           CASE WHEN f.version > w.done_version AND f.status = 'failed' AND f.created_at > now() - interval '24 hours'
                THEN f.created_at END AS failed_at
      FROM waiting w
      LEFT JOIN unfinished f ON f.owner_id = w.owner_id AND f.contact_id = w.contact_id
     WHERE
       -- being reviewed right now
       NOT COALESCE(f.version > w.done_version AND f.status <> 'failed' AND f.created_at > now() - interval '5 minutes', false)
       -- keeps failing
       AND NOT COALESCE(f.version > w.done_version AND f.status = 'failed' AND f.attempts >= p_max_failures
                        AND f.created_at > now() - interval '24 hours', false)
       -- a conversation, not only messages we sent
       AND EXISTS (SELECT 1 FROM messages i
                    WHERE i.user_id = w.owner_id AND i.contact_id = w.contact_id AND i.direction = 'inbound')
       AND (p_quiet_before IS NULL
            OR w.first_reply_at < p_quiet_before - interval '24 hours'
            OR NOT EXISTS (SELECT 1 FROM messages x
                            WHERE x.user_id = w.owner_id AND x.contact_id = w.contact_id
                              AND x.created_at > p_quiet_before
                              AND (x.direction = 'inbound' OR (x.meta->>'sent_by') IS NOT NULL)))
  ),
  ranked AS (
    SELECT r.*,
           row_number() OVER (PARTITION BY r.owner_id ORDER BY r.last_reply_at) AS turn,
           count(*) OVER () AS total,
           count(*) FILTER (WHERE r.failed_at IS NULL) OVER () AS untried
      FROM ready r
  )
  SELECT k.owner_id, k.contact_id, k.first_reply_at, k.last_reply_at, k.reply_count,
         k.reviewed_to, k.next_version, k.retry_id, k.attempts, k.calls_today, k.on_demand_today, k.total, k.untried
    FROM ranked k
   ORDER BY k.failed_at NULLS FIRST,
            CASE WHEN p_owner IS NULL THEN k.turn END,
            CASE WHEN p_owner IS NULL THEN k.last_reply_at END,
            k.last_reply_at DESC
   LIMIT GREATEST(p_limit, 0);
END
$$;

REVOKE ALL ON FUNCTION public.ai_review_pending(uuid, timestamptz, timestamptz, integer, integer, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_review_pending(uuid, timestamptz, timestamptz, integer, integer, timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
