-- 332: single marketing emails outside a campaign. Additive and idempotent.
--
-- One table for both kinds of single send:
--   * source 'api'              — POST /api/v1/email-marketing/send (recordApiSend)
--   * source 'journey' / 'other' — the CRM journey email step (sendMarketingEmail),
--     open / click tracked (migration 335 adds the event link and stats function).
-- API rows count toward the monthly max_email_sends_month allowance
-- (lib/email-marketing/server.ts sentThisMonth); journey rows are counted
-- through journey_events so they are not counted twice.

CREATE TABLE IF NOT EXISTS public.email_mkt_single_sends (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  source              text        NOT NULL DEFAULT 'journey',
  api_key_id          uuid,
  journey_id          uuid,                       -- crm journeys (no FK: a deleted journey keeps its history)
  journey_version     integer,
  node_id             text,
  enrolment_id        uuid,
  contact_id          uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  email               text        NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  subject             text,
  link_urls           jsonb       NOT NULL DEFAULT '[]'::jsonb,
  status              text        NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  provider_message_id text,
  error               text,
  sent_at             timestamptz,
  opened_at           timestamptz,
  open_count          integer     NOT NULL DEFAULT 0,
  clicked_at          timestamptz,
  click_count         integer     NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.email_mkt_single_sends DROP CONSTRAINT IF EXISTS email_mkt_single_sends_source_check;
ALTER TABLE public.email_mkt_single_sends ADD CONSTRAINT email_mkt_single_sends_source_check CHECK (source IN ('api', 'journey', 'other'));

CREATE INDEX IF NOT EXISTS email_mkt_single_sends_user_idx     ON public.email_mkt_single_sends (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS email_mkt_single_sends_month_idx    ON public.email_mkt_single_sends (user_id, source, sent_at DESC);
CREATE INDEX IF NOT EXISTS email_mkt_single_sends_contact_idx  ON public.email_mkt_single_sends (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS email_mkt_single_sends_provider_idx ON public.email_mkt_single_sends (provider_message_id) WHERE provider_message_id IS NOT NULL;

ALTER TABLE public.email_mkt_single_sends ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.email_mkt_single_sends FROM anon, authenticated;
GRANT ALL ON TABLE public.email_mkt_single_sends TO service_role;
