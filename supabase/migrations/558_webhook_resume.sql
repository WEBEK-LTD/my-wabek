-- 558: Resuming a paused outgoing webhook.
--
-- While a webhook is paused, the events that were waiting to be sent again
-- used to be marked as failed, so they never arrived. They now wait (up to
-- three days). When the webhook is resumed they go out in their old order, one
-- every p_step_ms, so that an endpoint that has just come back is not flooded.
--
-- Additive and idempotent.

CREATE OR REPLACE FUNCTION public.webhook_resume_deliveries(p_hook uuid, p_step_ms integer DEFAULT 1500)
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH q AS (
    SELECT id, row_number() OVER (ORDER BY created_at, next_attempt_at, id) AS n
    FROM webhook_deliveries
    WHERE hook_id = p_hook AND status = 'pending'
  ), moved AS (
    UPDATE webhook_deliveries d
    SET next_attempt_at = now() + (q.n - 1) * make_interval(secs => GREATEST(p_step_ms, 0) / 1000.0)
    FROM q WHERE d.id = q.id
    RETURNING d.id
  )
  SELECT count(*)::integer FROM moved;
$$;

REVOKE ALL ON FUNCTION public.webhook_resume_deliveries(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.webhook_resume_deliveries(uuid, integer) TO service_role;

NOTIFY pgrst, 'reload schema';
