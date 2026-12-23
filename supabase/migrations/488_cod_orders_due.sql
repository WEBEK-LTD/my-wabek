-- 488: cash-on-delivery confirmations — what the scheduled job has to do now.
-- Idempotent: safe to run more than once.
--
-- The job works for every account in one run. "The oldest waiting orders" is not
-- a usable list for it: an order without a time-out ("Give up after" = 0) stays
-- on it for ever, and a few hundred of those keep every other shop's reminders
-- and time-outs from running. So only orders with something to do are returned,
-- the first one of every account before anybody's second.

-- One row per thing to do:
--   reminder       no answer after "Reminder after" (not more than a day late:
--                  nobody is reminded of an order from last week)
--   no_answer      no answer after "Give up after"
--   unclear_reply  the same, but the customer wrote something that was neither yes nor no
--   no_date        the customer asked for another date and did not name one
--                  ("Give up after" after asking; a day when that is 0)
--   store_update   a decision the store has not received yet (waits 2^n minutes after n failures)
-- `late`: two days or more overdue, because the job did not run.
-- p_reminder_minutes / p_give_up_hours: the defaults of lib/crm-qw/server.ts, for
-- accounts that never saved these settings.
CREATE OR REPLACE FUNCTION public.crm_cod_due(
  p_reminder_minutes integer,
  p_give_up_hours    integer,
  p_sync_attempts    integer,
  p_limit            integer DEFAULT 100
)
RETURNS TABLE (todo text, late boolean, order_row jsonb)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  WITH waiting AS (
    SELECT o.id, o.user_id, o.status, o.payment_status, o.reminder_sent_at, o.replied_at,
           coalesce(o.sent_at, o.created_at) AS asked_at,
           make_interval(mins  => coalesce(CASE WHEN s.cod->>'reminder_after_minutes'  ~ '^\d{1,6}$' THEN (s.cod->>'reminder_after_minutes')::int  END, p_reminder_minutes)) AS remind,
           make_interval(hours => coalesce(CASE WHEN s.cod->>'auto_cancel_after_hours' ~ '^\d{1,6}$' THEN (s.cod->>'auto_cancel_after_hours')::int END, p_give_up_hours)) AS give_up
    FROM crm_orders o
    LEFT JOIN crm_qw_settings s ON s.user_id = o.user_id
    WHERE o.status IN ('awaiting_reply', 'reschedule_requested')
  ), steps AS (
    SELECT id, user_id, coalesce(replied_at, asked_at) AS since, 'no_date' AS todo,
           CASE WHEN give_up > interval '0' THEN give_up ELSE interval '1 day' END AS wait
    FROM waiting
    WHERE status = 'reschedule_requested'
    UNION ALL
    SELECT id, user_id, asked_at, CASE WHEN replied_at >= asked_at THEN 'unclear_reply' ELSE 'no_answer' END, give_up
    FROM waiting
    WHERE status = 'awaiting_reply' AND payment_status = 'unpaid' AND give_up > interval '0'
    UNION ALL
    SELECT id, user_id, asked_at, 'reminder', remind
    FROM waiting
    WHERE status = 'awaiting_reply' AND payment_status = 'unpaid' AND remind > interval '0' AND reminder_sent_at IS NULL
      AND now() < asked_at + remind + interval '1 day'
      AND (give_up = interval '0' OR now() < asked_at + give_up)
    UNION ALL
    SELECT id, user_id, updated_at, 'store_update',
           make_interval(mins => CASE WHEN store_sync_status = 'pending' THEN 2 ELSE power(2, store_sync_attempts)::int END)
    FROM crm_orders
    WHERE store_sync_status IN ('pending', 'failed') AND store_sync_attempts < p_sync_attempts
  ), due AS (
    SELECT id, todo, now() >= since + wait + interval '2 days' AS late,
           row_number() OVER (PARTITION BY user_id ORDER BY since + wait, id) AS turn
    FROM steps
    WHERE now() >= since + wait
  ), batch AS (
    SELECT * FROM due ORDER BY turn, random() LIMIT p_limit
  )
  SELECT b.todo, b.late, to_jsonb(o)
  FROM batch b
  JOIN crm_orders o ON o.id = b.id
  ORDER BY b.turn
$$;

REVOKE ALL ON FUNCTION public.crm_cod_due(integer, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_cod_due(integer, integer, integer, integer) TO service_role;

-- Orders whose question was already answered elsewhere while they kept waiting.
-- Paid: the payment confirmed them ("Mark as unpaid" opens the question again).
UPDATE public.crm_orders
SET status = 'confirmed', status_reason = 'paid', updated_at = now()
WHERE payment_status = 'paid'
  AND (status IN ('pending', 'awaiting_reply', 'failed') OR (status = 'flagged' AND status_reason IN ('blocklist', 'high_risk')));

-- Cancelled, refunded or shipped in a connected store.
UPDATE public.crm_orders o
SET status        = CASE WHEN r.stage IN ('cancelled', 'refunded') THEN 'cancelled' ELSE 'not_required' END,
    status_reason = CASE WHEN r.stage IN ('cancelled', 'refunded') THEN 'store_cancelled' ELSE 'store_shipped' END,
    updated_at    = now()
FROM public.integration_connections c
JOIN public.integration_records r ON r.connection_id = c.id AND r.kind = 'order'
WHERE c.user_id = o.user_id AND c.provider = o.source AND r.external_id = o.external_id
  AND r.stage IN ('cancelled', 'refunded', 'shipped', 'delivered')
  AND o.status IN ('pending', 'awaiting_reply', 'reschedule_requested', 'failed', 'flagged');

NOTIFY pgrst, 'reload schema';
