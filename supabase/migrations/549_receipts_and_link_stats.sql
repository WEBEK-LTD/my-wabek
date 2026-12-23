-- 549: Payment receipts for orders of the shop (commerce_orders), next to the
-- cash-on-delivery orders (crm_orders), and the numbers of one tracked link per
-- day of the account's time zone, counted in the database.
-- Additive and idempotent: safe to re-run.

ALTER TABLE public.crm_payment_receipts
  ADD COLUMN IF NOT EXISTS matched_commerce_order_id uuid REFERENCES public.commerce_orders(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS crm_payment_receipts_commerce_order_idx
  ON public.crm_payment_receipts (matched_commerce_order_id) WHERE matched_commerce_order_id IS NOT NULL;

-- As in 489, with the number of the shop order.
CREATE OR REPLACE FUNCTION public.crm_same_payment(p_receipt uuid)
RETURNS TABLE (id uuid, status text, amount numeric, currency text, created_at timestamptz, media_url text, order_number text)
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  WITH r AS (
    SELECT p.*, translate(upper(p.reference), '٠١٢٣٤٥٦٧٨٩ -_./#:', '0123456789') AS ref,
           -- Fewer than six digits is a note of the customer ("order 12"), not the provider's number.
           p.reference ~ '([0-9٠-٩][^0-9٠-٩]*){6}' AS numbered
    FROM crm_payment_receipts p
    WHERE p.id = p_receipt
  )
  SELECT o.id, o.status, o.amount, o.currency, o.created_at, o.media_url, coalesce(c.order_number, left(c.id::text, 8), s.number::text)
  FROM r
  JOIN crm_payment_receipts o ON o.user_id = r.user_id AND o.id <> r.id
  LEFT JOIN crm_orders c ON c.id = o.matched_order_id
  LEFT JOIN commerce_orders s ON s.id = o.matched_commerce_order_id
  WHERE o.image_hash = r.image_hash
     OR (r.numbered AND translate(upper(o.reference), '٠١٢٣٤٥٦٧٨٩ -_./#:', '0123456789') = r.ref)
     OR (o.amount = r.amount AND date_trunc('minute', o.paid_at) = date_trunc('minute', r.paid_at)
         AND (lower(o.sender_name) = lower(r.sender_name) OR o.contact_id = r.contact_id))
  ORDER BY o.created_at, o.id
  LIMIT 5
$$;
REVOKE ALL ON FUNCTION public.crm_same_payment(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_same_payment(uuid) TO service_role;

-- {days: [{date, clicks, leads}], devices: {ios: 12, …}} of one link since p_from.
CREATE OR REPLACE FUNCTION public.crm_wa_link_stats(p_link uuid, p_from timestamptz, p_tz text)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  WITH clicks AS (
    SELECT (clicked_at AT TIME ZONE p_tz)::date AS day, coalesce(nullif(device, ''), 'other') AS device, count(*) AS n
    FROM crm_wa_link_clicks WHERE link_id = p_link AND clicked_at >= p_from GROUP BY 1, 2
  ), leads AS (
    SELECT (created_at AT TIME ZONE p_tz)::date AS day, count(*) AS n
    FROM crm_attributions WHERE link_id = p_link AND first_touch AND created_at >= p_from GROUP BY 1
  )
  SELECT jsonb_build_object(
    'days', (SELECT coalesce(jsonb_agg(jsonb_build_object('date', d.day, 'clicks', d.clicks, 'leads', d.leads) ORDER BY d.day), '[]'::jsonb)
             FROM (SELECT day, sum(clicks) AS clicks, sum(leads) AS leads
                   FROM (SELECT day, n AS clicks, 0 AS leads FROM clicks UNION ALL SELECT day, 0, n FROM leads) x GROUP BY day) d),
    'devices', (SELECT coalesce(jsonb_object_agg(device, n), '{}'::jsonb) FROM (SELECT device, sum(n) AS n FROM clicks GROUP BY device) v))
$$;
REVOKE ALL ON FUNCTION public.crm_wa_link_stats(uuid, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_wa_link_stats(uuid, timestamptz, text) TO service_role;

NOTIFY pgrst, 'reload schema';
