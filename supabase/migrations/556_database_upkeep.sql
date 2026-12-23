-- 556: upkeep of the database itself. Additive and idempotent.
--
-- 1. Rows nobody reads any more were never deleted (old notices, expired codes,
--    one-time sign-in states, markers of messages sent to Wix shoppers). The
--    hourly governance job removes them in small groups through one function, so
--    a period can never be mistyped in a query of its own.
-- 2. The daily message chart looked its time zone up in pg_timezone_names, which
--    reads every time zone file of the server: about 0.7 s on each load.
-- 3. Twelve indexes exist twice under two names; each write kept both up to date.

-- ── 1. Old rows ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.purge_aged_rows(p_what text, p_limit integer DEFAULT 500)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n integer := 0;
  v_max integer := LEAST(GREATEST(COALESCE(p_limit, 500), 1), 5000);
BEGIN
  CASE p_what
    WHEN 'notifications' THEN
      DELETE FROM notifications WHERE id IN (
        SELECT id FROM notifications
         WHERE created_at < now() - interval '180 days' OR (is_read AND created_at < now() - interval '90 days')
         LIMIT v_max FOR UPDATE SKIP LOCKED);
    WHEN 'otp_pending' THEN
      DELETE FROM otp_pending WHERE id IN (
        SELECT id FROM otp_pending WHERE expires_at < now() - interval '7 days' LIMIT v_max FOR UPDATE SKIP LOCKED);
    WHEN 'otp_codes' THEN
      -- The codes of the running month count for the plan's message limit.
      DELETE FROM otp_codes WHERE id IN (
        SELECT id FROM otp_codes WHERE created_at < now() - interval '45 days' LIMIT v_max FOR UPDATE SKIP LOCKED);
    WHEN 'meta_oauth' THEN
      DELETE FROM system_settings WHERE key IN (
        SELECT key FROM system_settings
         WHERE key LIKE 'meta\_oauth\_%' AND updated_at < now() - interval '1 day' LIMIT v_max FOR UPDATE SKIP LOCKED);
    WHEN 'wix_sent' THEN
      DELETE FROM system_settings WHERE key IN (
        SELECT key FROM system_settings
         WHERE key LIKE 'wix\_sent\_%' AND updated_at < now() - interval '90 days' LIMIT v_max FOR UPDATE SKIP LOCKED);
    WHEN 'wix_booking_start' THEN
      -- By the date of the booking, never by age: it tells a moved booking from an
      -- unchanged one, also when the booking was made a year ahead.
      DELETE FROM system_settings WHERE key IN (
        SELECT key FROM system_settings
         WHERE key LIKE 'wix\_booking\_start\_%'
           AND value->>'start' ~ '^\d{4}-\d{2}-\d{2}'
           AND left(value->>'start', 10) < to_char(now() - interval '2 days', 'YYYY-MM-DD')
         LIMIT v_max FOR UPDATE SKIP LOCKED);
    ELSE
      RAISE EXCEPTION 'purge_aged_rows: unknown kind %', p_what;
  END CASE;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

-- ── 2. Daily messages of the dashboard chart (same answer, no zone file scan) ─
CREATE OR REPLACE FUNCTION public.dashboard_daily_messages_tz(p_user uuid, p_since timestamptz, p_tz text DEFAULT 'UTC')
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
         COUNT(*) FILTER (WHERE m.direction = 'outbound' AND COALESCE(m.status, '') <> 'failed')   AS sent,
         COUNT(*) FILTER (WHERE m.direction = 'outbound' AND m.status IN ('delivered', 'read'))      AS delivered,
         COUNT(*) FILTER (WHERE m.direction <> 'outbound')                                           AS received,
         COUNT(*) FILTER (WHERE m.direction = 'outbound' AND m.status = 'failed')                    AS failed
    FROM messages m
   WHERE m.user_id = p_user AND m.created_at >= p_since
   GROUP BY 1
   ORDER BY 1;
END;
$$;

DO $$
DECLARE
  v_sig text;
BEGIN
  FOREACH v_sig IN ARRAY ARRAY[
    'public.purge_aged_rows(text, integer)',
    'public.dashboard_daily_messages_tz(uuid, timestamptz, text)'
  ]
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_sig);
  END LOOP;
END $$;

-- ── 3. Second copies of indexes ─────────────────────────────────────────────
-- Dropped only where the other one is there with the same table, columns, order,
-- operator classes, expression and condition.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('idx_api_keys_hash', 'api_keys_key_hash_key'),
      ('idx_gift_invites_code', 'gift_invites_code_key'),
      ('idx_reseller_invites_code', 'reseller_invites_code_key'),
      ('idx_reseller_user', 'reseller_profiles_user_id_key'),
      ('idx_subscriptions_user_id', 'subscriptions_user_id_uidx'),
      ('idx_subscriptions_stripe_sub', 'subscriptions_stripe_subscription_id_key'),
      ('idx_logs_user_id', 'idx_system_logs_user_id'),
      ('idx_logs_created_at', 'idx_system_logs_created_at'),
      ('idx_tracked_links_code', 'tracked_links_short_code_key'),
      ('idx_users_email', 'users_email_key'),
      ('idx_users_api_key', 'users_api_key_key'),
      ('idx_wix_user_links_instance', 'wix_user_links_instance_uniq')
    ) AS t(extra, kept)
  LOOP
    IF EXISTS (
      SELECT 1
        FROM pg_index a
        JOIN pg_index b ON b.indrelid = a.indrelid AND b.indexrelid <> a.indexrelid
       WHERE a.indexrelid = to_regclass('public.' || r.extra)
         AND b.indexrelid = to_regclass('public.' || r.kept)
         AND b.indisvalid AND b.indisready
         AND a.indkey::text = b.indkey::text AND a.indclass::text = b.indclass::text AND a.indoption::text = b.indoption::text
         AND COALESCE(pg_get_expr(a.indexprs, a.indrelid), '') = COALESCE(pg_get_expr(b.indexprs, b.indrelid), '')
         AND COALESCE(pg_get_expr(a.indpred, a.indrelid), '') = COALESCE(pg_get_expr(b.indpred, b.indrelid), '')
         AND NOT a.indisunique
         AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = a.indexrelid)
    ) THEN
      EXECUTE format('DROP INDEX IF EXISTS public.%I', r.extra);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
