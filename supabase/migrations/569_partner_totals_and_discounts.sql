-- 569: partner programmes – exact totals, the discount a customer was promised,
-- one open payout request, and apps that missed their connection.
--
-- 1. The affiliate page, the payout check and the admin page added up lists
--    that stop at a number of rows, so an affiliate with many customers saw
--    (and could ask for) the wrong balance. affiliate_totals counts and adds up
--    everything in the database, for one affiliate or for a page of them.
-- 2. marketplace_partner_totals does the same for the sales of an app partner.
-- 3. reseller_referrals.discount_pct keeps the discount of the invite link the
--    customer signed up with. It was read from the link each time, so deleting
--    or changing the link changed what existing customers pay. NULL = signed up
--    before this migration: still read from the link.
-- 4. affiliate_referrals.reviewed_flags: the warnings an admin has looked at and
--    accepted, so the same warning does not hold every later commission again.
-- 5. marketplace_installs.connect_tries / connect_tried_at: a paid app whose
--    server did not answer is told again for a while instead of never.
-- 6. Two payout requests sent at the same moment could both be stored. The
--    database now allows one open request per affiliate and per reseller. If an
--    account already has two, that index is left out (a notice says so).
--
-- Additive and idempotent.

ALTER TABLE public.reseller_referrals ADD COLUMN IF NOT EXISTS discount_pct numeric(5,2);
ALTER TABLE public.affiliate_referrals ADD COLUMN IF NOT EXISTS reviewed_flags text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.marketplace_installs ADD COLUMN IF NOT EXISTS connect_tries integer NOT NULL DEFAULT 0;
ALTER TABLE public.marketplace_installs ADD COLUMN IF NOT EXISTS connect_tried_at timestamptz;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.affiliate_payouts WHERE status IN ('requested','approved') GROUP BY affiliate_id HAVING count(*) > 1) THEN
    RAISE NOTICE '569: an affiliate has two open payout requests, uq_affiliate_payouts_open not created';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS uq_affiliate_payouts_open ON public.affiliate_payouts (affiliate_id) WHERE status IN ('requested','approved');
  END IF;
  IF EXISTS (SELECT 1 FROM public.reseller_payouts WHERE status IN ('pending','processing') GROUP BY reseller_id HAVING count(*) > 1) THEN
    RAISE NOTICE '569: a reseller has two open payout requests, uq_reseller_payouts_open not created';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS uq_reseller_payouts_open ON public.reseller_payouts (reseller_id) WHERE status IN ('pending','processing');
  END IF;
END $$;

-- commissions: [{currency, status, amount}], net of reversals; a pending one whose
-- hold is over is listed as 'approved'. payouts: [{currency, status, amount}].
CREATE OR REPLACE FUNCTION public.affiliate_totals(p_affiliates uuid[])
RETURNS TABLE(affiliate_id uuid, signups bigint, paid bigint, flagged bigint, clicks bigint, clicks_30d bigint, commissions jsonb, payouts jsonb)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT a.id,
    r.signups, r.paid, r.flagged,
    k.clicks, k.clicks_30d,
    COALESCE(c.list, '[]'::jsonb),
    COALESCE(p.list, '[]'::jsonb)
  FROM public.affiliate_profiles a
  CROSS JOIN LATERAL (
    SELECT count(*) AS signups,
      count(*) FILTER (WHERE x.first_paid_at IS NOT NULL AND x.status <> 'rejected') AS paid,
      count(*) FILTER (WHERE x.status = 'flagged') AS flagged
    FROM public.affiliate_referrals x WHERE x.affiliate_id = a.id
  ) r
  CROSS JOIN LATERAL (
    SELECT count(*) AS clicks,
      count(*) FILTER (WHERE x.created_at >= now() - interval '30 days') AS clicks_30d
    FROM public.affiliate_clicks x WHERE x.affiliate_id = a.id
  ) k
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('currency', g.currency, 'status', g.st, 'amount', g.net)) AS list
    FROM (
      SELECT upper(x.currency) AS currency,
        CASE WHEN x.status = 'pending' AND x.available_at <= now() THEN 'approved' ELSE x.status END AS st,
        sum(greatest(0, x.amount - COALESCE(x.reversed_amount, 0))) AS net
      FROM public.affiliate_commissions x WHERE x.affiliate_id = a.id
      GROUP BY 1, 2
    ) g
  ) c ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('currency', g.currency, 'status', g.status, 'amount', g.total)) AS list
    FROM (
      SELECT upper(x.currency) AS currency, x.status, sum(x.amount) AS total
      FROM public.affiliate_payouts x WHERE x.affiliate_id = a.id
      GROUP BY 1, 2
    ) g
  ) p ON true
  WHERE a.id = ANY (p_affiliates);
$$;

REVOKE ALL ON FUNCTION public.affiliate_totals(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.affiliate_totals(uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION public.marketplace_partner_totals(p_partner uuid)
RETURNS TABLE(status text, currency text, partner_share numeric, sales bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT x.status::text, upper(x.currency), sum(x.partner_share), count(*)
  FROM public.marketplace_revenue x
  WHERE x.partner_id = p_partner
  GROUP BY 1, 2;
$$;

REVOKE ALL ON FUNCTION public.marketplace_partner_totals(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_partner_totals(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
