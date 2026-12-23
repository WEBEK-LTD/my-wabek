-- 462: Loyalty overview and cart recovery report counted in the database.
--
-- The API added up the rows itself, but gets at most 1,000 rows per request, so points,
-- coupon uses, abandoned carts and recovered revenue stopped growing there.
--
-- loyalty_totals(): one row. Points customers hold; since p_since points earned and
--   redeemed, coupon uses and the discount given.
-- cart_recovery_totals(): carts abandoned since p_since. "groups" per store and currency,
--   "daily" recovered revenue per UTC day and currency.
-- Additive and idempotent.

CREATE OR REPLACE FUNCTION public.loyalty_totals(p_user uuid, p_since timestamptz)
RETURNS TABLE (members bigint, outstanding bigint, issued bigint, redeemed bigint, coupon_uses bigint, coupon_discount numeric)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT a.members, a.outstanding, t.issued, t.redeemed, c.uses, c.discount
    FROM (SELECT count(*) AS members, COALESCE(sum(points_balance) FILTER (WHERE points_balance > 0), 0) AS outstanding
            FROM loyalty_accounts WHERE user_id = p_user) a
   CROSS JOIN (SELECT COALESCE(sum(points) FILTER (WHERE points > 0), 0) AS issued,
                      COALESCE(-sum(points) FILTER (WHERE kind = 'redeem'), 0) AS redeemed
                 FROM loyalty_transactions WHERE user_id = p_user AND created_at >= p_since) t
   CROSS JOIN (SELECT count(*) AS uses, COALESCE(sum(discount_amount), 0) AS discount
                 FROM coupon_redemptions WHERE user_id = p_user AND created_at >= p_since) c
$$;

CREATE OR REPLACE FUNCTION public.cart_recovery_totals(p_user uuid, p_since timestamptz)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH carts AS MATERIALIZED (
    SELECT source, currency, total, status, reminders_sent, COALESCE(recovered_amount, 0) AS amount,
           to_char(COALESCE(recovered_at, abandoned_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day
      FROM abandoned_carts WHERE user_id = p_user AND abandoned_at >= p_since
  )
  SELECT jsonb_build_object(
    'groups', COALESCE((SELECT jsonb_agg(to_jsonb(g)) FROM (
      SELECT source, currency, count(*) AS carts, sum(total) AS value,
             count(*) FILTER (WHERE reminders_sent > 0) AS reminded, sum(reminders_sent) AS reminders,
             count(*) FILTER (WHERE status = 'open') AS open,
             count(*) FILTER (WHERE status = 'recovered') AS recovered,
             COALESCE(sum(amount) FILTER (WHERE status = 'recovered'), 0) AS revenue
        FROM carts GROUP BY source, currency) g), '[]'::jsonb),
    'daily', COALESCE((SELECT jsonb_agg(to_jsonb(d)) FROM (
      SELECT day, currency, sum(amount) AS revenue
        FROM carts WHERE status = 'recovered' GROUP BY day, currency ORDER BY day) d), '[]'::jsonb))
$$;

REVOKE ALL ON FUNCTION public.loyalty_totals(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.loyalty_totals(uuid, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.cart_recovery_totals(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cart_recovery_totals(uuid, timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
