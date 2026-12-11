-- 377: Message logs — plan flag allow_message_logs (Dashboard → Logs, mobile Logs).
-- Additive and idempotent. On the first run every existing plan gets it
-- (it only shows the account's own sends); admins can turn it off per plan in
-- Admin → Plans. New plans start without it (column default false).
DO $$
DECLARE first_run boolean;
BEGIN
  first_run := NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'allow_message_logs');

  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_message_logs boolean DEFAULT false;

  IF first_run THEN
    UPDATE public.plans SET allow_message_logs = true;
  END IF;
END $$;
