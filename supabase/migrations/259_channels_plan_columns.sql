-- 259: CRM channels wave — plan gating. Additive, idempotent: the tier defaults
-- below are written only on the first run (when allow_omnichannel is added), so
-- a later re-run never overwrites what an admin changed in /admin/plans.
-- Custom plans get nothing (booleans default to false, limits to 0).
--
--   allow_omnichannel      Instagram/Messenger/Telegram/SMS/email inbox (#107)  Pro, Business
--   max_channel_accounts   connected non-WhatsApp channel accounts              Pro 5 · Business unlimited (-1)
--   allow_email_marketing  email campaigns via the account's provider (#108)    Pro, Business
--   max_email_sends_month  marketing emails per month                           Pro 10 000 · Business 100 000
--   allow_wa_groups        WhatsApp Web groups (#109)                           Starter, Pro, Business
--   allow_wa_newsletters   WhatsApp Channels posting (#109)                     Starter, Pro, Business
--   allow_google_reviews   Google Business Profile reviews (#110)               Pro, Business
--   allow_zapier_make      Zapier / Make REST hooks + actions (#103)            Pro, Business
--   allow_google_sheets    Google Sheets scheduled export (#103)                Pro, Business
--   max_sheets_syncs       Google Sheets sync jobs                              Pro 5 · Business unlimited (-1)
--
-- The server checks booleans with `=== true` (lib/channels/plan.ts).

DO $$
DECLARE first_run boolean;
BEGIN
  first_run := NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'allow_omnichannel');

  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_omnichannel     boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_channel_accounts  integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_email_marketing boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_email_sends_month integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_wa_groups       boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_wa_newsletters  boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_google_reviews  boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_zapier_make     boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_google_sheets   boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_sheets_syncs      integer DEFAULT 0;

  IF first_run THEN
    UPDATE public.plans SET
      allow_wa_groups = true, allow_wa_newsletters = true
    WHERE name ILIKE 'starter';

    UPDATE public.plans SET
      allow_omnichannel = true, max_channel_accounts = 5,
      allow_email_marketing = true, max_email_sends_month = 10000,
      allow_wa_groups = true, allow_wa_newsletters = true,
      allow_google_reviews = true, allow_zapier_make = true,
      allow_google_sheets = true, max_sheets_syncs = 5
    WHERE name ILIKE 'pro';

    UPDATE public.plans SET
      allow_omnichannel = true, max_channel_accounts = -1,
      allow_email_marketing = true, max_email_sends_month = 100000,
      allow_wa_groups = true, allow_wa_newsletters = true,
      allow_google_reviews = true, allow_zapier_make = true,
      allow_google_sheets = true, max_sheets_syncs = -1
    WHERE name ILIKE 'business';
  END IF;
END $$;
