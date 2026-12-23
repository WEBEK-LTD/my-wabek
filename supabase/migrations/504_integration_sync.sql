-- Connectors and outgoing webhooks:
--  * zapier_hooks.last_triggered_at / trigger_count: only in the CREATE TABLE of
--    008/009, which did nothing where the table already existed. Without them no
--    outgoing webhook, Zapier or Make trigger can be created, listed or delivered.
--  * integration_carts_due(): abandoned carts whose own store's delay has passed,
--    the stores taking turns, so one store with a long delay or many carts does
--    not hold up the reminders of the others.

ALTER TABLE public.zapier_hooks ADD COLUMN IF NOT EXISTS last_triggered_at timestamptz;
ALTER TABLE public.zapier_hooks ADD COLUMN IF NOT EXISTS trigger_count integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_integration_records_open_carts
  ON public.integration_records (connection_id, synced_at) WHERE kind = 'cart' AND stage = 'open';
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_queue
  ON public.webhook_deliveries (hook_id, next_attempt_at DESC) WHERE status = 'pending' AND attempts = 0;

CREATE OR REPLACE FUNCTION public.integration_carts_due(p_limit integer DEFAULT 50)
RETURNS TABLE (id uuid, connection_id uuid, external_id text, data jsonb, phone text)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH stores AS (
    SELECT c.id, make_interval(mins => GREATEST(15, COALESCE(NULLIF(substring(c.settings->>'cart_delay_minutes' FROM '^[0-9]{1,5}'), '')::int, 60))) AS wait
    FROM integration_connections c
    WHERE c.category = 'store'
  )
  SELECT due.id, due.connection_id, due.external_id, due.data, due.phone
  FROM stores s
  CROSS JOIN LATERAL (
    SELECT r.id, r.connection_id, r.external_id, r.data, r.phone, r.synced_at, row_number() OVER (ORDER BY r.synced_at) AS turn
    FROM integration_records r
    WHERE r.connection_id = s.id AND r.kind = 'cart' AND r.stage = 'open' AND r.synced_at < now() - s.wait
    ORDER BY r.synced_at
    LIMIT p_limit
  ) due
  ORDER BY due.turn, due.synced_at
  LIMIT p_limit
$$;
REVOKE ALL ON FUNCTION public.integration_carts_due(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.integration_carts_due(integer) TO service_role;

NOTIFY pgrst, 'reload schema';
