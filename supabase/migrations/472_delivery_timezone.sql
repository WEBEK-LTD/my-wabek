-- 472: The time zone of deliveries. Idempotent: safe to re-run.
--
-- Every account started on UTC, whether or not anybody chose it, so arrival
-- times were hours off. NULL now means "not chosen": the app then uses the
-- time zone of the account, or of the browser that opens the board first.
ALTER TABLE public.delivery_settings ALTER COLUMN timezone DROP DEFAULT;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'delivery_settings' AND column_name = 'timezone' AND is_nullable = 'NO') THEN
    ALTER TABLE public.delivery_settings ALTER COLUMN timezone DROP NOT NULL;
    UPDATE public.delivery_settings SET timezone = NULL WHERE timezone = 'UTC';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
