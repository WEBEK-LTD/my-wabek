-- 489: payment receipts — the other receipts that show the same payment.
-- Idempotent: safe to run more than once.
--
-- One transfer must not pay two orders: customers send the same picture again
-- for their next order, or a picture somebody else already used. A receipt that
-- shares its payment with another one is never accepted automatically, and the
-- person who checks it sees the other one.

ALTER TABLE public.crm_payment_receipts ADD COLUMN IF NOT EXISTS image_hash text;  -- sha256 of the picture

-- The same picture, the same number of the bank or wallet, or the same amount
-- at the same minute from the same sender.
CREATE OR REPLACE FUNCTION public.crm_same_payment(p_receipt uuid)
RETURNS TABLE (id uuid, status text, amount numeric, currency text, created_at timestamptz, media_url text, order_number text)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  WITH r AS (
    SELECT p.*, translate(upper(p.reference), '٠١٢٣٤٥٦٧٨٩ -_./#:', '0123456789') AS ref,
           -- Fewer than six digits is a note of the customer ("order 12"), not the provider's number.
           p.reference ~ '([0-9٠-٩][^0-9٠-٩]*){6}' AS numbered
    FROM crm_payment_receipts p
    WHERE p.id = p_receipt
  )
  SELECT o.id, o.status, o.amount, o.currency, o.created_at, o.media_url, coalesce(c.order_number, left(c.id::text, 8))
  FROM r
  JOIN crm_payment_receipts o ON o.user_id = r.user_id AND o.id <> r.id
  LEFT JOIN crm_orders c ON c.id = o.matched_order_id
  WHERE o.image_hash = r.image_hash
     OR (r.numbered AND translate(upper(o.reference), '٠١٢٣٤٥٦٧٨٩ -_./#:', '0123456789') = r.ref)
     OR (o.amount = r.amount AND date_trunc('minute', o.paid_at) = date_trunc('minute', r.paid_at)
         AND (lower(o.sender_name) = lower(r.sender_name) OR o.contact_id = r.contact_id))
  ORDER BY o.created_at, o.id
  LIMIT 5
$$;

REVOKE ALL ON FUNCTION public.crm_same_payment(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_same_payment(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
