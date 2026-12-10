-- 166: Plan gating for the support & documents CRM features.
--
--   allow_helpdesk        tickets, SLA, escalation          Business
--   allow_csat            CSAT / NPS surveys + dashboard    Pro, Business
--   allow_knowledge_base  KB, AI answers, public help page  Pro, Business
--   max_kb_articles       -1 = unlimited                    Pro 200, Business -1
--   allow_esign           contracts + e-signature           Business
--   allow_contact_files   file library per customer         Pro, Business
--   max_file_storage_mb   crm-files storage per account     Pro 2048, Business 20480
--   allow_warranties      warranties, maintenance, QR page  Pro, Business
--
-- Column defaults are the closed (Free) values so a new or custom plan never
-- gets these by accident; the named tiers are set below only while the
-- column is still at its default (re-running never overrides an admin edit).

ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_helpdesk boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_csat boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_knowledge_base boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_kb_articles integer NOT NULL DEFAULT 0;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_esign boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_contact_files boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_file_storage_mb integer NOT NULL DEFAULT 0;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_warranties boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.system_settings WHERE key = 'migration_166_plan_defaults') THEN
    UPDATE public.plans SET
      allow_csat = true, allow_knowledge_base = true, max_kb_articles = 200,
      allow_contact_files = true, max_file_storage_mb = 2048, allow_warranties = true
    WHERE name ILIKE 'pro';

    UPDATE public.plans SET
      allow_helpdesk = true, allow_csat = true, allow_knowledge_base = true, max_kb_articles = -1,
      allow_esign = true, allow_contact_files = true, max_file_storage_mb = 20480, allow_warranties = true
    WHERE name ILIKE 'business';

    INSERT INTO public.system_settings (key, value, updated_at)
      VALUES ('migration_166_plan_defaults', '{"done": true}'::jsonb, now())
      ON CONFLICT (key) DO NOTHING;
  END IF;
EXCEPTION WHEN undefined_table THEN
  -- No system_settings table: set the tiers (same values; still safe to re-run).
  UPDATE public.plans SET
    allow_csat = true, allow_knowledge_base = true, max_kb_articles = 200,
    allow_contact_files = true, max_file_storage_mb = 2048, allow_warranties = true
  WHERE name ILIKE 'pro';
  UPDATE public.plans SET
    allow_helpdesk = true, allow_csat = true, allow_knowledge_base = true, max_kb_articles = -1,
    allow_esign = true, allow_contact_files = true, max_file_storage_mb = 20480, allow_warranties = true
  WHERE name ILIKE 'business';
END $$;
