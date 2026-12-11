-- 335 — Open / click tracking for single marketing emails (crm/gaps #1).
--
-- Campaign recipients live in email_mkt_recipients (campaign_id NOT NULL,
-- UNIQUE (campaign_id, email)). Single sends outside a campaign — today the
-- CRM journey email step (lib/email-marketing/server.ts sendMarketingEmail) —
-- get their own table instead of loosening that constraint: additive, no
-- change to the campaign runner, its claim function or its stats.
--
-- The tracking endpoints (/api/public/email/o and /c) accept a signed token
-- naming a row here ({ s: id }); clicks only redirect to the row's own frozen
-- link list, as for campaigns. Journey per-step stats read opened / clicked
-- per (journey, version, node).
--
-- Idempotent; server-only (service_role), like the other email_mkt_* tables.

CREATE TABLE IF NOT EXISTS public.email_mkt_single_sends (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  source              text        NOT NULL DEFAULT 'journey' CHECK (source IN ('journey', 'other')),
  journey_id          uuid,                       -- crm journeys (no FK: a deleted journey keeps its history)
  journey_version     integer,
  node_id             text,
  enrolment_id        uuid,
  contact_id          uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  email               text        NOT NULL,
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

CREATE INDEX IF NOT EXISTS email_mkt_single_sends_user_idx     ON public.email_mkt_single_sends (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS email_mkt_single_sends_journey_idx  ON public.email_mkt_single_sends (journey_id, journey_version, node_id) WHERE journey_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS email_mkt_single_sends_contact_idx  ON public.email_mkt_single_sends (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS email_mkt_single_sends_provider_idx ON public.email_mkt_single_sends (provider_message_id) WHERE provider_message_id IS NOT NULL;

-- Events of single sends go to the same event log (recipient_id stays null).
ALTER TABLE public.email_mkt_events ADD COLUMN IF NOT EXISTS single_send_id uuid REFERENCES public.email_mkt_single_sends(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS email_mkt_events_single_send_idx ON public.email_mkt_events (single_send_id) WHERE single_send_id IS NOT NULL;

-- Per-step counts of a journey version (one round trip for the builder's live stats).
CREATE OR REPLACE FUNCTION public.email_mkt_journey_step_stats(p_owner uuid, p_journey uuid, p_version integer)
RETURNS TABLE (node_id text, sent bigint, opened bigint, clicked bigint)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT s.node_id,
         count(*) FILTER (WHERE s.status = 'sent'),
         count(*) FILTER (WHERE s.status = 'sent' AND s.opened_at IS NOT NULL),
         count(*) FILTER (WHERE s.status = 'sent' AND s.clicked_at IS NOT NULL)
    FROM email_mkt_single_sends s
   WHERE s.user_id = p_owner AND s.journey_id = p_journey AND s.journey_version = p_version AND s.node_id IS NOT NULL
   GROUP BY s.node_id
$$;
REVOKE ALL ON FUNCTION public.email_mkt_journey_step_stats(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_mkt_journey_step_stats(uuid, uuid, integer) TO service_role;

ALTER TABLE public.email_mkt_single_sends ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.email_mkt_single_sends FROM anon, authenticated;
GRANT ALL ON TABLE public.email_mkt_single_sends TO service_role;
