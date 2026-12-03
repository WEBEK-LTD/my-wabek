-- =====================================================================
-- 041 — Campaign reliability + analytics helpers
--
-- Additive and idempotent. The app keeps working when this has not run
-- yet: every function below is called through db.rpc() with a fallback
-- (lib/campaign-counters.ts, pages/api/campaigns/[id]/messages.ts,
-- pages/api/dashboard/stats.ts).
--
--   1. increment_campaign_counters()  atomic +/- of the campaign counters
--      (sent / delivered / read / failed). Used by the sender and by the
--      Cloud API + WhatsApp Web status webhooks, so concurrent updates are
--      never lost and the sender never overwrites webhook increments.
--   2. campaign_message_summary()     per-status message counts of one
--      campaign (the report page no longer downloads every message row).
--   3. campaign_failure_reasons()     failure reasons of one campaign,
--      grouped, most frequent first.
--   4. dashboard_daily_messages_tz()  daily chart grouped by the user's
--      time zone (026's dashboard_daily_messages groups by UTC); "sent"
--      excludes failed messages, which get their own column.
--      tracked_links_click_total() sums every link's clicks.
--   5. otp_codes index for the per-phone invalidation / cooldown lookups.
--
-- Functions are server-only, like 026/030: no EXECUTE for anon /
-- authenticated / PUBLIC, EXECUTE for service_role.
-- =====================================================================

-- ── 1. Atomic campaign counters ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.increment_campaign_counters(
  p_campaign  uuid,
  p_sent      integer DEFAULT 0,
  p_delivered integer DEFAULT 0,
  p_read      integer DEFAULT 0,
  p_failed    integer DEFAULT 0
)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  UPDATE campaigns
     SET sent_count      = GREATEST(0, COALESCE(sent_count, 0)      + COALESCE(p_sent, 0)),
         delivered_count = GREATEST(0, COALESCE(delivered_count, 0) + COALESCE(p_delivered, 0)),
         read_count      = GREATEST(0, COALESCE(read_count, 0)      + COALESCE(p_read, 0)),
         failed_count    = GREATEST(0, COALESCE(failed_count, 0)    + COALESCE(p_failed, 0)),
         updated_at      = NOW()
   WHERE id = p_campaign;
$$;

-- ── 2. Per-status message counts of a campaign ──────────────────────────
CREATE OR REPLACE FUNCTION public.campaign_message_summary(p_campaign uuid, p_user uuid)
RETURNS TABLE (status text, n bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT COALESCE(m.status, 'sent') AS status, COUNT(*) AS n
    FROM messages m
   WHERE m.campaign_id = p_campaign AND m.user_id = p_user
   GROUP BY 1;
$$;

-- ── 3. Failure reasons of a campaign ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.campaign_failure_reasons(p_campaign uuid, p_user uuid, p_limit integer DEFAULT 20)
RETURNS TABLE (reason text, code text, n bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT NULLIF(COALESCE(m.meta->>'error', m.meta->>'error_msg'), '') AS reason,
         NULLIF(COALESCE(m.meta->>'code', m.meta->>'error_code'), '')  AS code,
         COUNT(*) AS n
    FROM messages m
   WHERE m.campaign_id = p_campaign AND m.user_id = p_user AND m.status = 'failed'
   GROUP BY 1, 2
   ORDER BY 3 DESC
   LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
$$;

-- ── 4. Daily chart in the user's time zone ──────────────────────────────
CREATE OR REPLACE FUNCTION public.dashboard_daily_messages_tz(p_user uuid, p_since timestamptz, p_tz text DEFAULT 'UTC')
RETURNS TABLE (day date, sent bigint, delivered bigint, received bigint, failed bigint)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_tz text := 'UTC';
BEGIN
  IF p_tz IS NOT NULL AND p_tz <> '' AND EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p_tz) THEN
    v_tz := p_tz;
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

-- ── 4b. Total link clicks of an account (the dashboard summed at most 1,000 rows)
CREATE OR REPLACE FUNCTION public.tracked_links_click_total(p_user uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT COALESCE(SUM(COALESCE(click_count, 0)), 0)::bigint FROM tracked_links WHERE user_id = p_user;
$$;

-- ── 5. OTP lookups (per-phone invalidation of earlier codes) ────────────
CREATE INDEX IF NOT EXISTS idx_otp_codes_user_phone ON public.otp_codes (user_id, phone, created_at DESC);

-- ── Lockdown (same as 026/030) ──────────────────────────────────────────
DO $$
DECLARE
  v_sig text;
BEGIN
  FOREACH v_sig IN ARRAY ARRAY[
    'public.increment_campaign_counters(uuid, integer, integer, integer, integer)',
    'public.campaign_message_summary(uuid, uuid)',
    'public.campaign_failure_reasons(uuid, uuid, integer)',
    'public.dashboard_daily_messages_tz(uuid, timestamptz, text)',
    'public.tracked_links_click_total(uuid)'
  ]
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', v_sig);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', v_sig);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_sig);
    END IF;
  END LOOP;
END $$;
