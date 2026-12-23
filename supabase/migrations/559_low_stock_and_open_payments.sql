-- Shop: products that are really low, and orders that no longer wait for a payment.
--
-- 1. The Low stock card and filter counted products whose owner had been told
--    ("low_stock_alerted_at"): imported products and a raised threshold were
--    missed, sold-out products were counted twice. commerce_low_stock is the
--    rule itself, as a computed column PostgREST can filter by:
--    in stock, and at or below the product's own threshold, else the store's (5).
-- 2. An order whose payment link expired stayed "payment pending" for good.
--    The code now sets it back to unpaid; this does it for the orders so far.
--
-- Additive and idempotent.

CREATE OR REPLACE FUNCTION public.commerce_low_stock(p public.commerce_products)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT p.track_inventory AND p.is_active AND p.stock_qty > 0 AND p.stock_qty <= COALESCE(
    p.low_stock_threshold,
    (SELECT s.low_stock_threshold FROM commerce_settings s WHERE s.user_id = p.user_id),
    5)
$$;
REVOKE ALL ON FUNCTION public.commerce_low_stock(public.commerce_products) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commerce_low_stock(public.commerce_products) TO service_role;

UPDATE public.commerce_orders o
   SET payment_status = 'unpaid', updated_at = now()
 WHERE o.payment_status = 'pending'
   AND NOT EXISTS (SELECT 1 FROM public.commerce_payments p WHERE p.order_id = o.id AND p.status = 'pending');

NOTIFY pgrst, 'reload schema';
