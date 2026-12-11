-- 239: CRM insights & B2B — plan gating (roadmap #90–#92, #96–#98).
-- Additive, idempotent: tier values are written only on the first run (when
-- allow_companies is added), so a re-run never overwrites what an admin
-- changed in /admin/plans. Custom plans get nothing (booleans default false;
-- the server checks `=== true`, lib/insights/plan.ts).
--
--                          Free   Starter  Pro     Business
--   allow_companies        —      ✓        ✓       ✓          companies / B2B (#96)
--   max_companies          0      500      10000   -1 (unlimited)
--   allow_branches         —      —        ✓       ✓          branches & regions (#98)
--   max_branches           0      0        5       -1
--   allow_custom_objects   —      —        —       ✓          custom objects (#97)
--   max_custom_objects     0      0        0       20         object types
--   allow_churn_forecast   —      —        ✓       ✓          churn risk + revenue forecast (#90)
--   allow_rfm              —      —        ✓       ✓          RFM segments + CLV (#91)
--   allow_photo_reco       —      —        ✓       ✓          product match from a photo (#92)
--   max_photo_reco_month   0      0        300     2000       pictures read per month

DO $$
DECLARE first_run boolean;
BEGIN
  first_run := NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'allow_companies');

  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_companies       boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_companies         integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_branches        boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_branches          integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_custom_objects  boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_custom_objects    integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_churn_forecast  boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_rfm             boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_photo_reco      boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_photo_reco_month  integer DEFAULT 0;

  IF first_run THEN
    UPDATE public.plans SET allow_companies = true, max_companies = 500
     WHERE name ILIKE 'starter';

    UPDATE public.plans SET
      allow_companies = true, max_companies = 10000,
      allow_branches = true, max_branches = 5,
      allow_churn_forecast = true, allow_rfm = true,
      allow_photo_reco = true, max_photo_reco_month = 300
     WHERE name ILIKE 'pro';

    UPDATE public.plans SET
      allow_companies = true, max_companies = -1,
      allow_branches = true, max_branches = -1,
      allow_custom_objects = true, max_custom_objects = 20,
      allow_churn_forecast = true, allow_rfm = true,
      allow_photo_reco = true, max_photo_reco_month = 2000
     WHERE name ILIKE 'business';
  END IF;
END $$;
