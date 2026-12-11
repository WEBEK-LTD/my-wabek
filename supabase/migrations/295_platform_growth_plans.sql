-- 295: Platform growth — plan gating. Additive, idempotent: the defaults below
-- are written only on the first run (when allow_marketplace is added), so a
-- re-run never overwrites what an admin changed in /admin/plans. Custom plans
-- get nothing (booleans default to false; the server checks `=== true`).
--
--   allow_marketplace          install add-ons from the marketplace (#126)   Starter, Pro, Business
--   max_marketplace_installs   live installs per account                    Starter 3 · Pro 10 · Business unlimited (-1)
--   allow_savings_widget       "WABEK saved you" widget (#128)               Starter, Pro, Business
--   allow_academy              in-app academy (#127)                        every tier (Free included)
--
-- The affiliate program (#116) and the trial (#129) are platform programs,
-- not plan features.

DO $$
DECLARE first_run boolean;
BEGIN
  first_run := NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'allow_marketplace');

  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_marketplace        boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_marketplace_installs integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_savings_widget     boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_academy            boolean DEFAULT false;

  IF first_run THEN
    UPDATE public.plans SET allow_academy = true
    WHERE name ILIKE 'free';

    UPDATE public.plans SET allow_marketplace = true, max_marketplace_installs = 3,
      allow_savings_widget = true, allow_academy = true
    WHERE name ILIKE 'starter';

    UPDATE public.plans SET allow_marketplace = true, max_marketplace_installs = 10,
      allow_savings_widget = true, allow_academy = true
    WHERE name ILIKE 'pro';

    UPDATE public.plans SET allow_marketplace = true, max_marketplace_installs = -1,
      allow_savings_widget = true, allow_academy = true
    WHERE name ILIKE 'business';
  END IF;
END $$;
