-- 305: Plan gating for the field-team features (roadmap #117–#121).
--
--   allow_business_cards       rep business cards (#119)          Starter, Pro, Business
--   max_business_cards         -1 = unlimited                     Starter 3, Pro 15, Business -1
--   allow_kiosk                shop tablet / kiosk mode (#117)    Pro, Business
--   max_kiosk_devices          paired tablets                     Pro 3, Business 25
--   allow_warranty_labels      QR serial labels + scans (#118)    Pro, Business
--   max_warranty_serials_month serials printed per month          Pro 5000, Business -1
--   allow_field_map            map, routes, visits, offline (#120) Pro, Business
--   max_geocodes_month         address look-ups per month         Pro 2000, Business 20000
--   allow_team_challenges      challenges and rewards (#121)      Pro, Business
--   max_active_challenges      running at the same time           Pro 5, Business -1
--
-- Column defaults are the closed (Free) values; the named tiers are set once
-- (system_settings marker), so re-running never overrides an admin edit.

ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_business_cards boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_business_cards integer NOT NULL DEFAULT 0;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_kiosk boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_kiosk_devices integer NOT NULL DEFAULT 0;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_warranty_labels boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_warranty_serials_month integer NOT NULL DEFAULT 0;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_field_map boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_geocodes_month integer NOT NULL DEFAULT 0;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_team_challenges boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_active_challenges integer NOT NULL DEFAULT 0;

-- Geocoding usage per account and month (plan limit max_geocodes_month).
CREATE TABLE IF NOT EXISTS public.field_usage (
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  month       date NOT NULL,              -- first day of the month (UTC)
  geocodes    integer NOT NULL DEFAULT 0,
  serials     integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, month)
);
ALTER TABLE public.field_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.field_usage FROM anon, authenticated;
GRANT ALL ON TABLE public.field_usage TO service_role;

CREATE OR REPLACE FUNCTION public.field_usage_add(p_user uuid, p_kind text, p_n integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m date := date_trunc('month', now() AT TIME ZONE 'UTC')::date; v integer;
BEGIN
  INSERT INTO public.field_usage (user_id, month) VALUES (p_user, m) ON CONFLICT DO NOTHING;
  IF p_kind = 'geocodes' THEN
    UPDATE public.field_usage SET geocodes = geocodes + p_n WHERE user_id = p_user AND month = m RETURNING geocodes INTO v;
  ELSE
    UPDATE public.field_usage SET serials = serials + p_n WHERE user_id = p_user AND month = m RETURNING serials INTO v;
  END IF;
  RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.field_usage_add(uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.field_usage_add(uuid, text, integer) TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.system_settings WHERE key = 'migration_305_plan_defaults') THEN
    UPDATE public.plans SET allow_business_cards = true, max_business_cards = 3
    WHERE name ILIKE 'starter';
    UPDATE public.plans SET
      allow_business_cards = true, max_business_cards = 15, allow_kiosk = true, max_kiosk_devices = 3,
      allow_warranty_labels = true, max_warranty_serials_month = 5000, allow_field_map = true, max_geocodes_month = 2000,
      allow_team_challenges = true, max_active_challenges = 5
    WHERE name ILIKE 'pro';
    UPDATE public.plans SET
      allow_business_cards = true, max_business_cards = -1, allow_kiosk = true, max_kiosk_devices = 25,
      allow_warranty_labels = true, max_warranty_serials_month = -1, allow_field_map = true, max_geocodes_month = 20000,
      allow_team_challenges = true, max_active_challenges = -1
    WHERE name ILIKE 'business';
    INSERT INTO public.system_settings (key, value, updated_at)
      VALUES ('migration_305_plan_defaults', '{"done": true}'::jsonb, now())
      ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;
