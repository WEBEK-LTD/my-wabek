-- Abandoned-cart reminders, referral figures.
--
-- 1. A number that is offline for ten minutes ended the reminders of a cart for good, and a
--    cart stayed "In sequence" for ever after its last reminder. reminder_step is the next
--    reminder of the cart (NULL = as many as were sent: older rows), reminder_tries how often
--    it was tried without success.
-- 2. cart_reminders_expire(): open carts older than the account's "Stop after (days)".
-- 3. cart_reminders_due(): the due carts, the accounts in turns. The carts of an account whose
--    reminders are off, or of a store it switched off, wait without a new date.
-- 4. referral_totals(): the figures of all links; the page added up the first 200.
-- 5. referral_bump(): counts a visit, a friend or a purchase in one statement; two at the
--    same moment used to count as one.
--
-- Additive and idempotent.

ALTER TABLE public.abandoned_carts ADD COLUMN IF NOT EXISTS reminder_step smallint;
ALTER TABLE public.abandoned_carts ADD COLUMN IF NOT EXISTS reminder_tries smallint NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS abandoned_carts_open_age_idx ON public.abandoned_carts (abandoned_at) WHERE status = 'open';

-- As lib/growth/settings.ts reads it: 7 days when nothing is stored, 1 to 60.
CREATE OR REPLACE FUNCTION public.cart_expire_days(p_settings jsonb)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN p_settings->'cart'->>'expire_days' ~ '^[0-9]{1,4}(\.[0-9]+)?$'
              THEN LEAST(60, GREATEST(1, floor((p_settings->'cart'->>'expire_days')::numeric)::integer)) ELSE 7 END
$$;

CREATE OR REPLACE FUNCTION public.cart_reminders_expire(p_limit integer DEFAULT 2000)
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH old AS (
    SELECT c.id FROM abandoned_carts c LEFT JOIN growth_settings g ON g.user_id = c.user_id
     WHERE c.status = 'open' AND c.abandoned_at < now() - interval '1 day'
       AND c.abandoned_at < now() - make_interval(days => cart_expire_days(g.settings))
     ORDER BY c.abandoned_at LIMIT p_limit FOR UPDATE OF c SKIP LOCKED
  ), done AS (
    UPDATE abandoned_carts c SET status = 'expired', next_reminder_at = NULL, locked_until = NULL, updated_at = now()
      FROM old WHERE c.id = old.id RETURNING 1
  )
  SELECT count(*)::integer FROM done
$$;

CREATE OR REPLACE FUNCTION public.cart_reminders_due(p_limit integer DEFAULT 50)
RETURNS SETOF public.abandoned_carts LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.*
    FROM (SELECT c.id, c.next_reminder_at, row_number() OVER (PARTITION BY c.user_id ORDER BY c.next_reminder_at, c.id) AS turn
            FROM abandoned_carts c JOIN growth_settings g ON g.user_id = c.user_id
           WHERE c.status = 'open' AND c.next_reminder_at <= now() AND (c.locked_until IS NULL OR c.locked_until < now())
             AND g.settings->'cart'->>'enabled' = 'true'
             AND COALESCE(g.settings->'cart'->'sources'->>c.source, 'true') <> 'false') d
    JOIN abandoned_carts a ON a.id = d.id
   ORDER BY d.turn, d.next_reminder_at
   LIMIT p_limit
$$;

CREATE OR REPLACE FUNCTION public.referral_totals(p_user uuid)
RETURNS TABLE(codes bigint, clicks bigint, signups bigint, conversions bigint, points bigint, revenue numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*), COALESCE(sum(c.clicks), 0), COALESCE(sum(c.signups), 0), COALESCE(sum(c.conversions), 0),
         COALESCE(sum(c.points_earned), 0), COALESCE(sum(c.revenue), 0)
    FROM referral_codes c WHERE c.user_id = p_user
$$;

CREATE OR REPLACE FUNCTION public.referral_bump(p_code uuid, p_clicks integer, p_signups integer, p_conversions integer, p_points integer, p_revenue numeric)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE referral_codes SET clicks = clicks + p_clicks, signups = signups + p_signups, conversions = conversions + p_conversions,
         points_earned = points_earned + p_points, revenue = revenue + p_revenue
   WHERE id = p_code
$$;

REVOKE ALL ON FUNCTION public.cart_expire_days(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cart_reminders_expire(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cart_reminders_due(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.referral_totals(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.referral_bump(uuid, integer, integer, integer, integer, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cart_expire_days(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.cart_reminders_expire(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.cart_reminders_due(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.referral_totals(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.referral_bump(uuid, integer, integer, integer, integer, numeric) TO service_role;

NOTIFY pgrst, 'reload schema';
