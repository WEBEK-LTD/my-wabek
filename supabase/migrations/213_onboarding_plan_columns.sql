-- 213: Plan gating for onboarding, lead capture, chat widget and WhatsApp Flows.
-- Additive, idempotent: the defaults are written only on the first run (when
-- allow_industry_templates is added), so a re-run never overwrites what an
-- admin changed in /admin/plans. Custom plans get nothing (booleans false).
--
--   allow_industry_templates  industry template packs (#46)        Free, Starter, Pro, Business
--   allow_lead_forms          website lead forms (#26)             Starter, Pro, Business
--   max_lead_forms            active forms                          Starter 3 · Pro 25 · Business unlimited (-1)
--   allow_wa_button           floating WhatsApp button (#26)        Starter, Pro, Business
--   allow_chat_widget         website chat → WhatsApp (#111)        Pro, Business
--   allow_wa_flows            WhatsApp Flows (#27, Cloud API)       Pro, Business
--   max_wa_flows              Flows                                 Pro 10 · Business unlimited (-1)
--
-- The setup wizard and sample data (#47) are available on every plan.

DO $$
DECLARE first_run boolean;
BEGIN
  first_run := NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'allow_industry_templates');

  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_industry_templates boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_lead_forms         boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_lead_forms           integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_wa_button          boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_chat_widget        boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_wa_flows           boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_wa_flows             integer DEFAULT 0;

  IF first_run THEN
    UPDATE public.plans SET allow_industry_templates = true
    WHERE name ILIKE 'free';

    UPDATE public.plans SET allow_industry_templates = true,
      allow_lead_forms = true, max_lead_forms = 3, allow_wa_button = true
    WHERE name ILIKE 'starter';

    UPDATE public.plans SET allow_industry_templates = true,
      allow_lead_forms = true, max_lead_forms = 25, allow_wa_button = true,
      allow_chat_widget = true, allow_wa_flows = true, max_wa_flows = 10
    WHERE name ILIKE 'pro';

    UPDATE public.plans SET allow_industry_templates = true,
      allow_lead_forms = true, max_lead_forms = -1, allow_wa_button = true,
      allow_chat_widget = true, allow_wa_flows = true, max_wa_flows = -1
    WHERE name ILIKE 'business';
  END IF;
END $$;
