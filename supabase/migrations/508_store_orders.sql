-- Store orders, shipments and invoices of the connectors:
--  * integration_events.retry_at / record_id: an automatic invoice that failed for
--    a passing reason (keys refused, program not reachable) is made later.
--  * integration_shipments_due(): the open shipments not looked at for longest, a
--    few of every connection, so a shop with thousands does not hold up the others.
--  * Account names of SMSA, Bosta and Qoyod were the same for everybody, so only one
--    WABEK account could connect them; Odoo's was the database and user number, which
--    two companies can share. New connections get their own name; saved ones here.

ALTER TABLE public.integration_events ADD COLUMN IF NOT EXISTS retry_at timestamptz;
ALTER TABLE public.integration_events ADD COLUMN IF NOT EXISTS record_id uuid;
CREATE INDEX IF NOT EXISTS idx_integration_events_retry ON public.integration_events (retry_at) WHERE retry_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_integration_shipments_open
  ON public.integration_shipments (connection_id, last_checked_at NULLS FIRST) WHERE stage NOT IN ('delivered', 'returned', 'cancelled');

CREATE OR REPLACE FUNCTION public.integration_shipments_due(p_each integer DEFAULT 25, p_limit integer DEFAULT 500)
RETURNS TABLE (connection_id uuid, tracking_number text)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT c.id, due.tracking_number
  FROM integration_connections c
  CROSS JOIN LATERAL (
    SELECT s.tracking_number, s.last_checked_at
    FROM integration_shipments s
    WHERE s.connection_id = c.id AND s.stage NOT IN ('delivered', 'returned', 'cancelled')
      AND (s.last_checked_at IS NULL OR s.last_checked_at < now() - interval '55 minutes')
    ORDER BY s.last_checked_at NULLS FIRST
    LIMIT p_each
  ) due
  WHERE c.category = 'shipping' AND c.status <> 'disconnected'
  ORDER BY min(COALESCE(due.last_checked_at, '-infinity')) OVER (PARTITION BY c.id), c.id, due.last_checked_at NULLS FIRST
  LIMIT p_limit
$$;
REVOKE ALL ON FUNCTION public.integration_shipments_due(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.integration_shipments_due(integer, integer) TO service_role;

UPDATE public.integration_connections SET external_account_id = provider || ':' || id
WHERE provider IN ('smsa', 'bosta', 'qoyod') AND external_account_id = provider;

UPDATE public.integration_connections SET external_account_id = regexp_replace(settings->>'url', '^https?://|/+$', '', 'g') || ':' || external_account_id
WHERE provider = 'odoo' AND external_account_id ~ '^[^:]*:[0-9]+$' AND COALESCE(settings->>'url', '') <> '';

NOTIFY pgrst, 'reload schema';
