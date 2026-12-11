-- 186: CRM growth — plan gating. Additive, idempotent: the defaults below are written
-- only on the first run (when allow_quotes is added), so a later re-run never
-- overwrites what an admin changed in /admin/plans. Custom plans get nothing.
--
--   allow_quotes            quotes (#56)                     Pro, Business
--   max_quotes_month        quotes created per month          Pro 300 · Business unlimited (-1)
--   allow_loyalty           coupons + loyalty points (#69)    Pro, Business
--   max_coupons             active coupon codes               Pro 50 · Business unlimited (-1)
--   allow_referrals         referral program (#70)            Pro, Business
--   allow_review_requests   Google review requests (#36)      Pro, Business
--   allow_auto_campaigns    birthday / renewal / win-back (#35) Pro, Business
--   allow_cart_recovery     abandoned-cart reminders (#34)    Pro, Business
--   max_cart_reminders      reminders per cart (1–3)          Pro 3 · Business 3
--
-- Booleans default to false so a custom plan never gets a growth feature by
-- accident; the server checks `=== true` (lib/growth/plan.ts).

DO $$
DECLARE first_run boolean;
BEGIN
  first_run := NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'allow_quotes');

  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_quotes          boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_quotes_month      integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_loyalty         boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_coupons           integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_referrals       boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_review_requests boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_auto_campaigns  boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_cart_recovery   boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_cart_reminders    integer DEFAULT 0;

  IF first_run THEN
    UPDATE public.plans SET
      allow_quotes = true, max_quotes_month = 300,
      allow_loyalty = true, max_coupons = 50,
      allow_referrals = true, allow_review_requests = true,
      allow_auto_campaigns = true, allow_cart_recovery = true, max_cart_reminders = 3
    WHERE name ILIKE 'pro';

    UPDATE public.plans SET
      allow_quotes = true, max_quotes_month = -1,
      allow_loyalty = true, max_coupons = -1,
      allow_referrals = true, allow_review_requests = true,
      allow_auto_campaigns = true, allow_cart_recovery = true, max_cart_reminders = 3
    WHERE name ILIKE 'business';
  END IF;
END $$;
