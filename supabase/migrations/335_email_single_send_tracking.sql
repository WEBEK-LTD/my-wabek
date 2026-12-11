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

-- The table itself is created by migration 332 (shared with API sends).
-- Columns below are re-asserted so this file also works on a database where
-- an earlier, narrower 332 ran.
ALTER TABLE public.email_mkt_single_sends
  ADD COLUMN IF NOT EXISTS journey_id      uuid,
  ADD COLUMN IF NOT EXISTS journey_version integer,
  ADD COLUMN IF NOT EXISTS node_id         text,
  ADD COLUMN IF NOT EXISTS enrolment_id    uuid,
  ADD COLUMN IF NOT EXISTS link_urls       jsonb       NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS status          text        NOT NULL DEFAULT 'sending',
  ADD COLUMN IF NOT EXISTS error           text,
  ADD COLUMN IF NOT EXISTS opened_at       timestamptz,
  ADD COLUMN IF NOT EXISTS open_count      integer     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS clicked_at      timestamptz,
  ADD COLUMN IF NOT EXISTS click_count     integer     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS created_at      timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at      timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.email_mkt_single_sends ALTER COLUMN source SET DEFAULT 'journey';
ALTER TABLE public.email_mkt_single_sends ALTER COLUMN sent_at DROP NOT NULL;
ALTER TABLE public.email_mkt_single_sends DROP CONSTRAINT IF EXISTS email_mkt_single_sends_source_check;
ALTER TABLE public.email_mkt_single_sends ADD CONSTRAINT email_mkt_single_sends_source_check CHECK (source IN ('api', 'journey', 'other'));

CREATE INDEX IF NOT EXISTS email_mkt_single_sends_journey_idx  ON public.email_mkt_single_sends (journey_id, journey_version, node_id) WHERE journey_id IS NOT NULL;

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

