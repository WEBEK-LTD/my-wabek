-- 496: refunds and lost disputes take back a reseller's earning; plans without
-- an end date really have none.
--
--  * reseller_earnings.reverses_id: a negative line that belongs to an earning
--    (one per earning; its amount follows how much of the payment is refunded or
--    disputed, so a repeated Stripe event changes nothing and a dispute that is
--    won gives the money back).
--  * subscriptions.current_period_end may be empty: an account the admin gave a
--    plan with no end date used to get an invented end 365 days later.
-- Safe to run again.

ALTER TABLE reseller_earnings ADD COLUMN IF NOT EXISTS reverses_id UUID REFERENCES reseller_earnings(id) ON DELETE CASCADE;
ALTER TABLE reseller_earnings ADD COLUMN IF NOT EXISTS refund_share NUMERIC;
ALTER TABLE reseller_earnings ADD COLUMN IF NOT EXISTS dispute_share NUMERIC;
CREATE UNIQUE INDEX IF NOT EXISTS reseller_earnings_reverses_uidx ON reseller_earnings(reverses_id) WHERE reverses_id IS NOT NULL;

-- p_refund: refunded part of the payment (0..1), p_dispute: disputed part that is
-- open or lost (0 once won). NULL = unknown, keep what is stored.
-- Returns what changed for each reseller (negative = taken back).
CREATE OR REPLACE FUNCTION reseller_reverse_earning(p_invoice text, p_refund numeric DEFAULT NULL, p_dispute numeric DEFAULT NULL)
RETURNS TABLE (reseller_id uuid, delta numeric)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  e reseller_earnings%ROWTYPE;
  r reseller_earnings%ROWTYPE;
  v_refund numeric;
  v_dispute numeric;
  v_target numeric;
  v_delta numeric;
BEGIN
  IF COALESCE(p_invoice, '') = '' THEN RETURN; END IF;
  FOR e IN SELECT * FROM reseller_earnings x
            WHERE x.payment_ref = p_invoice AND x.reverses_id IS NULL AND x.amount > 0
            ORDER BY x.id FOR UPDATE
  LOOP
    r := NULL;
    SELECT * INTO r FROM reseller_earnings x WHERE x.reverses_id = e.id;
    v_refund  := LEAST(1, GREATEST(COALESCE(r.refund_share, 0), COALESCE(p_refund, 0)));
    v_dispute := LEAST(1, GREATEST(0, COALESCE(p_dispute, r.dispute_share, 0)));
    v_target  := -ROUND(e.amount * LEAST(1, v_refund + v_dispute), 2);
    v_delta   := v_target - COALESCE(r.amount, 0);
    IF r.id IS NULL THEN
      IF v_target = 0 THEN CONTINUE; END IF;
      INSERT INTO reseller_earnings (reseller_id, referred_user_id, amount, gross_amount, platform_fee, source, reverses_id, refund_share, dispute_share)
      VALUES (e.reseller_id, e.referred_user_id, v_target, 0, 0,
              CASE WHEN v_dispute > 0 THEN 'dispute' ELSE 'refund' END, e.id, v_refund, v_dispute);
    ELSE
      UPDATE reseller_earnings x
         SET amount = v_target, refund_share = v_refund, dispute_share = v_dispute,
             source = CASE WHEN v_dispute > 0 THEN 'dispute' ELSE 'refund' END
       WHERE x.id = r.id;
    END IF;
    IF v_delta = 0 THEN CONTINUE; END IF;
    -- May go below zero when the earning was already paid out: the next
    -- earnings fill it up before anything is paid again.
    UPDATE reseller_profiles p
       SET balance_pending = COALESCE(p.balance_pending, 0) + v_delta,
           balance_total   = COALESCE(p.balance_total, 0) + v_delta,
           updated_at      = now()
     WHERE p.user_id = e.reseller_id;
    UPDATE reseller_referrals f
       SET total_earned = COALESCE(f.total_earned, 0) + v_delta
     WHERE f.reseller_id = e.reseller_id AND f.referred_user_id = e.referred_user_id;
    reseller_id := e.reseller_id;
    delta := v_delta;
    RETURN NEXT;
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION reseller_reverse_earning(text, numeric, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION reseller_reverse_earning(text, numeric, numeric) TO service_role;

-- ── Plans without an end date ───────────────────────────────────────────────
ALTER TABLE subscriptions ALTER COLUMN current_period_end DROP NOT NULL;
UPDATE subscriptions s
   SET current_period_end = NULL
  FROM users u
 WHERE u.id = s.user_id
   AND s.stripe_subscription_id IS NULL
   AND s.status IN ('active', 'trialing', 'past_due')
   AND s.current_period_end IS NOT NULL
   AND u.plan_expires_at IS NULL
   AND u.plan_id = s.plan_id;

NOTIFY pgrst, 'reload schema';
