-- 332: single marketing emails sent through the public API
-- (POST /api/v1/email-marketing/send → sendMarketingEmail). Additive and idempotent.
--
-- Each row counts toward the monthly max_email_sends_month allowance
-- (lib/email-marketing/server.ts sentThisMonth), next to campaign recipients
-- and journey email steps. provider_message_id lets support match a provider
-- event to the send.

CREATE TABLE IF NOT EXISTS public.email_mkt_single_sends (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id          uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  email               text        NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  subject             text,
  source              text        NOT NULL DEFAULT 'api' CHECK (source IN ('api')),
  api_key_id          uuid,
  provider_message_id text,
  sent_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_email_mkt_single_sends_month ON public.email_mkt_single_sends (user_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_mkt_single_sends_provider ON public.email_mkt_single_sends (provider_message_id) WHERE provider_message_id IS NOT NULL;

ALTER TABLE public.email_mkt_single_sends ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.email_mkt_single_sends FROM anon, authenticated;
GRANT ALL ON TABLE public.email_mkt_single_sends TO service_role;
