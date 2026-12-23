-- 500: a fixed code for the four standard plans, and when an account's paid plan ended.
--
-- plans.code: Free, Starter, Pro and Business were found by their name, so
-- renaming "Free" removed every limit of accounts without a plan, and renaming
-- "Pro" lost App Store purchases. The name is now only a label. Own plans have
-- no code.
-- users.plan_ended_at: set when an account goes from a paid plan (or a trial of
-- one) back to Free, cleared when it gets one again. "Plan expired" in the
-- admin's e-mail broadcasts reads it: the expiry job empties plan_expires_at.
-- Idempotent.

ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS code text;

UPDATE public.plans p SET code = c.code
  FROM (
    SELECT DISTINCT ON (lower(btrim(name))) id, lower(btrim(name)) AS code
      FROM public.plans
     WHERE lower(btrim(name)) IN ('free', 'starter', 'pro', 'business')
     ORDER BY lower(btrim(name)), COALESCE(is_active, true) DESC, id
  ) c
 WHERE p.id = c.id AND p.code IS NULL
   AND NOT EXISTS (SELECT 1 FROM public.plans x WHERE x.code = c.code);

CREATE UNIQUE INDEX IF NOT EXISTS plans_code_key ON public.plans (code) WHERE code IS NOT NULL;

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS plan_ended_at timestamptz;

CREATE OR REPLACE FUNCTION public.users_default_free_plan() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  free_id uuid;
  old_paid boolean := false;
  new_paid boolean := false;
BEGIN
  IF NEW.plan_id IS NULL AND NEW.sub_account_of IS NULL THEN
    SELECT id INTO free_id
      FROM public.plans
     WHERE code = 'free' OR (lower(btrim(name)) = 'free' AND code IS NULL)
     ORDER BY (code = 'free') DESC NULLS LAST, COALESCE(is_active, true) DESC, id
     LIMIT 1;
    IF free_id IS NOT NULL THEN
      NEW.plan_id := free_id;
      NEW.plan_expires_at := NULL;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.plan_id IS DISTINCT FROM OLD.plan_id THEN
    SELECT COALESCE(bool_or(id = OLD.plan_id), false), COALESCE(bool_or(id = NEW.plan_id), false)
      INTO old_paid, new_paid
      FROM public.plans WHERE id IN (OLD.plan_id, NEW.plan_id) AND code IS DISTINCT FROM 'free';
    IF new_paid THEN NEW.plan_ended_at := NULL;
    ELSIF old_paid THEN NEW.plan_ended_at := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.users_default_free_plan() FROM PUBLIC, anon, authenticated;

-- Accounts on Free whose plan ended before this migration, as far as it was recorded.
UPDATE public.users u SET plan_ended_at = e.ended
  FROM (
    SELECT user_id, max(ended) AS ended FROM (
      SELECT s.user_id, LEAST(COALESCE(s.current_period_end, s.updated_at), now()) AS ended
        FROM public.subscriptions s
        JOIN public.plans p ON p.id = s.plan_id AND p.code IS DISTINCT FROM 'free'
       WHERE s.status IN ('cancelled', 'canceled', 'expired')
      UNION ALL
      SELECT t.user_id, t.ends_at FROM public.platform_trials t WHERE t.status = 'expired'
    ) x GROUP BY user_id
  ) e
 WHERE u.id = e.user_id AND u.plan_ended_at IS NULL
   AND u.plan_id IN (SELECT id FROM public.plans WHERE code = 'free');

NOTIFY pgrst, 'reload schema';
