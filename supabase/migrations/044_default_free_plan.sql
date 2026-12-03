-- Every account owner always has a plan: new sign-ups, expired plans, cancelled
-- subscriptions and "remove plan" all land on the Free plan instead of NULL.
-- Team members (users.sub_account_of set) work under their owner's plan and are left as-is.
CREATE OR REPLACE FUNCTION public.users_default_free_plan()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  free_id uuid;
BEGIN
  IF NEW.plan_id IS NULL AND NEW.sub_account_of IS NULL THEN
    SELECT id INTO free_id
      FROM public.plans
     WHERE name ILIKE 'free' AND COALESCE(is_active, true)
     ORDER BY COALESCE(price_monthly, 0), created_at
     LIMIT 1;
    IF free_id IS NOT NULL THEN
      NEW.plan_id := free_id;
      NEW.plan_expires_at := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS users_default_free_plan ON public.users;
CREATE TRIGGER users_default_free_plan
  BEFORE INSERT OR UPDATE OF plan_id, sub_account_of ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.users_default_free_plan();

-- Existing owners without a plan.
UPDATE public.users u
   SET plan_id = p.id, plan_expires_at = NULL
  FROM (SELECT id FROM public.plans WHERE name ILIKE 'free' AND COALESCE(is_active, true)
         ORDER BY COALESCE(price_monthly, 0), created_at LIMIT 1) p
 WHERE u.plan_id IS NULL AND u.sub_account_of IS NULL;
