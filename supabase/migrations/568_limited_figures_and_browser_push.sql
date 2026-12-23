-- 568: the home chart of a member limited to some numbers, and one push
-- subscription per browser.
--
-- 1. The daily chart of Home and Analytics counted every number of the account
--    for a team member who may only see some of them. dashboard_daily_numbers_tz
--    is dashboard_daily_messages_tz (556) for a list of numbers.
-- 2. push_subscriptions held one row per person, so allowing notifications on a
--    second browser silently ended them on the first. A row now belongs to a
--    browser (its push endpoint). Old rows stay and get their endpoint here.
--
-- Additive and idempotent.

CREATE OR REPLACE FUNCTION public.dashboard_daily_numbers_tz(p_user uuid, p_since timestamptz, p_tz text, p_numbers uuid[])
RETURNS TABLE(day date, sent bigint, delivered bigint, received bigint, failed bigint)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_tz text := 'UTC';
BEGIN
  IF p_tz IS NOT NULL AND p_tz <> '' THEN
    BEGIN
      PERFORM now() AT TIME ZONE p_tz;
      v_tz := p_tz;
    EXCEPTION WHEN invalid_parameter_value THEN
      v_tz := 'UTC';
    END;
  END IF;
  RETURN QUERY
  SELECT (m.created_at AT TIME ZONE v_tz)::date AS day,
         COUNT(*) FILTER (WHERE m.direction = 'outbound' AND COALESCE(m.status, '') <> 'failed'),
         COUNT(*) FILTER (WHERE m.direction = 'outbound' AND m.status IN ('delivered', 'read')),
         COUNT(*) FILTER (WHERE m.direction <> 'outbound'),
         COUNT(*) FILTER (WHERE m.direction = 'outbound' AND m.status = 'failed')
    FROM messages m
   WHERE m.user_id = p_user AND m.created_at >= p_since AND m.instance_id = ANY (p_numbers)
   GROUP BY 1
   ORDER BY 1;
END;
$$;

REVOKE ALL ON FUNCTION public.dashboard_daily_numbers_tz(uuid, timestamptz, text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dashboard_daily_numbers_tz(uuid, timestamptz, text, uuid[]) TO service_role;

ALTER TABLE public.push_subscriptions ADD COLUMN IF NOT EXISTS endpoint text;

DO $$
DECLARE
  r record;
BEGIN
  -- Rows written before this column; a text that is not JSON keeps no endpoint.
  FOR r IN SELECT id, subscription FROM public.push_subscriptions WHERE endpoint IS NULL LOOP
    BEGIN
      UPDATE public.push_subscriptions SET endpoint = r.subscription::jsonb ->> 'endpoint' WHERE id = r.id;
    EXCEPTION WHEN others THEN
      NULL;
    END;
  END LOOP;
  -- The same browser saved for two people: the later one uses it now.
  DELETE FROM public.push_subscriptions a USING public.push_subscriptions b
   WHERE a.endpoint = b.endpoint AND (a.updated_at, a.id) < (b.updated_at, b.id);
  -- One row per person ends here, whatever name the rule has.
  FOR r IN
    SELECT c.conname FROM pg_constraint c
     WHERE c.conrelid = 'public.push_subscriptions'::regclass AND c.contype = 'u'
       AND (SELECT array_agg(a.attname::text) FROM pg_attribute a WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)) = ARRAY['user_id']
  LOOP
    EXECUTE format('ALTER TABLE public.push_subscriptions DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_key ON public.push_subscriptions (endpoint);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON public.push_subscriptions (user_id);

NOTIFY pgrst, 'reload schema';
