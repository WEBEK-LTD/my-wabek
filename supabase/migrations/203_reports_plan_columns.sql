-- 203: CRM reports — plan gating. Additive, idempotent: the tier values below
-- are written only on the first run (when allow_sales_reports is added), so a
-- re-run never overwrites what an admin changed in /admin/plans. Custom plans
-- get nothing (booleans default to false; the server checks `=== true`).
--
--   column                    feature                                   Free  Starter  Pro   Business
--   allow_sales_reports       sales reports, basic (#39)                 –     ✓        ✓     ✓
--   allow_advanced_reports    full reports: velocity, owners, products,  –     –        ✓     ✓
--                             agents, sources, comparison, XLSX
--   allow_weekly_report       weekly report by email / WhatsApp (#41)    –     ✓        ✓     ✓
--   allow_morning_brief       morning brief + team brief (#42)           –     –        ✓     ✓
--   allow_custom_dashboards   dashboard builder (#40)                    –     –        ✓     ✓
--   max_dashboards            dashboards per account (-1 = unlimited)    0     0        10    -1
--   allow_sales_goals         goals, commissions, leaderboard (#43)      –     –        ✓     ✓
--   allow_bi_connectors       BI feeds: Looker Studio, Power BI (#104)   –     –        –     ✓

DO $$
DECLARE first_run boolean;
BEGIN
  first_run := NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'allow_sales_reports');

  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_sales_reports     boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_advanced_reports  boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_weekly_report     boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_morning_brief     boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_custom_dashboards boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_dashboards          integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_sales_goals       boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_bi_connectors     boolean DEFAULT false;

  IF first_run THEN
    UPDATE public.plans SET
      allow_sales_reports = true, allow_weekly_report = true
    WHERE name ILIKE 'starter';

    UPDATE public.plans SET
      allow_sales_reports = true, allow_advanced_reports = true, allow_weekly_report = true, allow_morning_brief = true,
      allow_custom_dashboards = true, max_dashboards = 10, allow_sales_goals = true
    WHERE name ILIKE 'pro';

    UPDATE public.plans SET
      allow_sales_reports = true, allow_advanced_reports = true, allow_weekly_report = true, allow_morning_brief = true,
      allow_custom_dashboards = true, max_dashboards = -1, allow_sales_goals = true, allow_bi_connectors = true
    WHERE name ILIKE 'business';
  END IF;
END $$;
