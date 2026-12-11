-- 375: Message logs — sends that failed before a messages row existed.
-- Additive and idempotent: safe to run more than once. The app keeps working
-- before it runs (writes are skipped and the Logs page shows message rows only).
--
-- A failed send only lands in public.messages when the provider accepted it
-- first (Meta / WhatsApp Web failures reported later by status webhooks). The
-- rest — API validation errors, no connected number, plan limit, opted-out
-- recipient, outside the 24-hour window, a provider error on the send call —
-- used to leave no trace. They are recorded here:
--   source        api | campaign | automation | chatbot | notification | …
--                 (the raw messages.meta.source values; lib/message-logs/sources.ts)
--   api_key_id    the API key of an API request (null for dashboard sessions)
--   endpoint      e.g. /api/v1/send, /api/gateway/whatsapp
--   http_status   status the API answered with (API rows)
--   error_code    Meta code (131026 …), WABEK code (plan_limit …) or wa_web_*
--   message_id    messages.id when a row exists after all (rare)
-- Kept 90 days: purge_message_send_failures() is called by the hourly
-- governance sweep (pages/api/cron/governance.ts).

CREATE TABLE IF NOT EXISTS public.message_send_failures (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  source          text        NOT NULL DEFAULT 'system',
  api_key_id      uuid        REFERENCES public.api_keys(id) ON DELETE SET NULL,
  endpoint        text,
  instance_id     uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  channel         text        NOT NULL DEFAULT 'whatsapp',
  to_phone        text,
  http_status     integer,
  error_code      text,
  error_message   text,
  message_id      uuid,
  campaign_id     uuid,
  content_preview text,
  meta            jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_msf_user_created
  ON public.message_send_failures (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_msf_user_source_created
  ON public.message_send_failures (user_id, source, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_msf_created
  ON public.message_send_failures (created_at);
CREATE INDEX IF NOT EXISTS idx_msf_api_key
  ON public.message_send_failures (api_key_id) WHERE api_key_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_msf_instance
  ON public.message_send_failures (instance_id) WHERE instance_id IS NOT NULL;

-- Server-only table (service role), like webhook_deliveries (032).
ALTER TABLE public.message_send_failures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.message_send_failures FROM anon, authenticated;
GRANT ALL ON TABLE public.message_send_failures TO service_role;
DROP POLICY IF EXISTS message_send_failures_service ON public.message_send_failures;
CREATE POLICY message_send_failures_service ON public.message_send_failures
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Retention: delete rows older than `keep_days` (at most `max_rows` per call
-- so one sweep never holds a long lock). Returns the number deleted.
CREATE OR REPLACE FUNCTION public.purge_message_send_failures(keep_days integer DEFAULT 90, max_rows integer DEFAULT 20000)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE n integer;
BEGIN
  WITH old AS (
    SELECT id FROM public.message_send_failures
     WHERE created_at < now() - make_interval(days => GREATEST(keep_days, 1))
     LIMIT GREATEST(max_rows, 1)
  )
  DELETE FROM public.message_send_failures f USING old WHERE f.id = old.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.purge_message_send_failures(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_message_send_failures(integer, integer) TO service_role;
