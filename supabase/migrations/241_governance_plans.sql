-- 241: Plan gating for governance (roadmap #99 #100 #101 #102 #105).
--
--   allow_record_scopes       per-member record access + teams        Pro, Business
--   allow_audit_log           audit trail (view)                      Starter, Pro, Business
--   allow_audit_export        audit trail + consent log CSV export    Business
--   allow_privacy_center      consent log, data subject requests      Starter, Pro, Business
--   allow_login_security      enforce 2FA, IP allow-list, sessions     Business
--   allow_sso                 SSO (OIDC) for team members             Business
--   allow_backups             scheduled backups + recycle bin         Business
--   allow_retention_policies  auto-delete old messages / files        Business
--   allow_agency_mode         linked client workspaces + switcher     Business
--   max_linked_workspaces     -1 = unlimited                          Business 25
--
-- Column defaults are the closed (Free) values so a new or custom plan never
-- gets these by accident; the named tiers are set below only on the first run
-- (re-running never overrides an admin edit).

ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_record_scopes      boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_audit_log          boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_audit_export       boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_privacy_center     boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_login_security     boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_sso                boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_backups            boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_retention_policies boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_agency_mode        boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_linked_workspaces    integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.system_settings WHERE key = 'migration_241_plan_defaults') THEN
    UPDATE public.plans SET allow_audit_log = true, allow_privacy_center = true
    WHERE name ILIKE 'starter';

    UPDATE public.plans SET allow_audit_log = true, allow_privacy_center = true, allow_record_scopes = true
    WHERE name ILIKE 'pro';

    UPDATE public.plans SET
      allow_record_scopes = true, allow_audit_log = true, allow_audit_export = true, allow_privacy_center = true,
      allow_login_security = true, allow_sso = true, allow_backups = true, allow_retention_policies = true,
      allow_agency_mode = true, max_linked_workspaces = 25
    WHERE name ILIKE 'business';

    INSERT INTO public.system_settings (key, value, updated_at)
      VALUES ('migration_241_plan_defaults', '{"done": true}'::jsonb, now())
      ON CONFLICT (key) DO NOTHING;
  END IF;
EXCEPTION WHEN undefined_table THEN
  -- No system_settings table: set the tiers (same values; still safe to re-run).
  UPDATE public.plans SET allow_audit_log = true, allow_privacy_center = true WHERE name ILIKE 'starter';
  UPDATE public.plans SET allow_audit_log = true, allow_privacy_center = true, allow_record_scopes = true WHERE name ILIKE 'pro';
  UPDATE public.plans SET
    allow_record_scopes = true, allow_audit_log = true, allow_audit_export = true, allow_privacy_center = true,
    allow_login_security = true, allow_sso = true, allow_backups = true, allow_retention_policies = true,
    allow_agency_mode = true, max_linked_workspaces = 25
  WHERE name ILIKE 'business';
END $$;
