-- 282: plan gating for journeys (#114), the sandbox (#125) and landing pages (#115).
-- Additive, idempotent: the defaults below are written only on the first run
-- (when allow_journeys is added), so a re-run never overwrites what an admin
-- changed in /admin/plans. Custom plans get nothing (booleans default false).
--
--                                   Free  Starter  Pro   Business
--   allow_journeys                   -      -       -      ✓
--   max_journeys (active)            0      0       0      -1 (unlimited)
--   max_journey_enrolments_month     0      0       0      50000
--   allow_flow_sandbox               -      -       ✓      ✓
--   max_test_sends_day               0      0       20     100
--   allow_landing_pages              -      ✓       ✓      ✓
--   max_landing_pages                0      3       20     -1
--
-- The server checks booleans with `=== true` (lib/journeys/plan.ts).

DO $$
DECLARE first_run boolean;
BEGIN
  first_run := NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'allow_journeys');

  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_journeys               boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_journeys                 integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_journey_enrolments_month integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_flow_sandbox           boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_test_sends_day           integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_landing_pages          boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_landing_pages            integer DEFAULT 0;

  IF first_run THEN
    UPDATE public.plans SET allow_landing_pages = true, max_landing_pages = 3
    WHERE name ILIKE 'starter';

    UPDATE public.plans SET allow_flow_sandbox = true, max_test_sends_day = 20,
      allow_landing_pages = true, max_landing_pages = 20
    WHERE name ILIKE 'pro';

    UPDATE public.plans SET allow_journeys = true, max_journeys = -1, max_journey_enrolments_month = 50000,
      allow_flow_sandbox = true, max_test_sends_day = 100,
      allow_landing_pages = true, max_landing_pages = -1
    WHERE name ILIKE 'business';
  END IF;
END $$;
