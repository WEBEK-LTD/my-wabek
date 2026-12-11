-- 251: CRM email marketing (#108) — campaigns sent through the ACCOUNT's own
-- email provider (SMTP / SendGrid / Mailgun / Amazon SES), audiences from
-- segments / tags / lifecycle / RFM, unsubscribe + suppression list, open and
-- click tracking, bounce / complaint handling. Separate from WABEK's own
-- platform emails (email_broadcasts, lib/email.ts).
--
-- Additive and idempotent. Every row is scoped to the account owner (user_id).
-- Server-only tables (RLS on, no anon / authenticated grants), like 110.

-- ── Settings: one row per account ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.email_mkt_settings (
  user_id               uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  -- lib/channels/email-transport EmailProviderConfig; secrets sealed with secret-box
  provider_config       jsonb,
  company_name          text,
  physical_address      text,
  brand_color           text        NOT NULL DEFAULT '#0B8A92',
  default_language      text        NOT NULL DEFAULT 'en' CHECK (default_language IN ('en', 'ar', 'fr', 'tr')),
  -- Unguessable token in the provider event webhook URL
  webhook_token         text        NOT NULL DEFAULT encode(gen_random_bytes(24), 'hex'),
  -- Mailgun HTTP webhook signing key / SendGrid signed-webhook public key (sealed)
  webhook_signing_key   text,
  last_test_at          timestamptz,
  last_test_ok          boolean,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS email_mkt_settings_webhook_token_uq ON public.email_mkt_settings(webhook_token);

-- ── Campaigns ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.email_mkt_campaigns (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name          text        NOT NULL,
  subject       text        NOT NULL DEFAULT '',
  preheader     text,
  from_name     text,
  language      text        NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'fr', 'tr')),
  blocks        jsonb       NOT NULL DEFAULT '[]'::jsonb,
  -- { type: all|segment|tags|lifecycle|rfm, segment_id?, tags?, tag_operator?, stages?, rfm? }
  audience      jsonb       NOT NULL DEFAULT '{"type":"all"}'::jsonb,
  status        text        NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft', 'scheduled', 'sending', 'paused_limit', 'sent', 'cancelled', 'failed')),
  scheduled_at  timestamptz,
  started_at    timestamptz,
  completed_at  timestamptz,
  -- Links of the blocks frozen at send time: click tracking only ever redirects here
  link_urls     text[]      NOT NULL DEFAULT '{}',
  total         integer     NOT NULL DEFAULT 0,
  last_error    text,
  created_by    uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_mkt_campaigns_user_idx ON public.email_mkt_campaigns(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS email_mkt_campaigns_due_idx ON public.email_mkt_campaigns(status, scheduled_at)
  WHERE status IN ('scheduled', 'sending', 'paused_limit');
CREATE INDEX IF NOT EXISTS email_mkt_campaigns_created_by_idx ON public.email_mkt_campaigns(created_by);

-- ── Recipients: one row per (campaign, email) ─────────────────────────────
CREATE TABLE IF NOT EXISTS public.email_mkt_recipients (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  campaign_id         uuid        NOT NULL REFERENCES public.email_mkt_campaigns(id) ON DELETE CASCADE,
  contact_id          uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  email               text        NOT NULL,
  name                text,
  status              text        NOT NULL DEFAULT 'queued'
                      CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'bounced', 'complained', 'unsubscribed', 'skipped')),
  attempts            integer     NOT NULL DEFAULT 0,
  next_attempt_at     timestamptz NOT NULL DEFAULT now(),
  provider_message_id text,
  error               text,
  sent_at             timestamptz,
  opened_at           timestamptz,
  open_count          integer     NOT NULL DEFAULT 0,
  clicked_at          timestamptz,
  click_count         integer     NOT NULL DEFAULT 0,
  unsubscribed_at     timestamptz,
  bounced_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, email)
);
CREATE INDEX IF NOT EXISTS email_mkt_recipients_user_sent_idx ON public.email_mkt_recipients(user_id, sent_at) WHERE sent_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS email_mkt_recipients_queue_idx ON public.email_mkt_recipients(campaign_id, status, next_attempt_at);
CREATE INDEX IF NOT EXISTS email_mkt_recipients_contact_idx ON public.email_mkt_recipients(contact_id);
CREATE INDEX IF NOT EXISTS email_mkt_recipients_provider_idx ON public.email_mkt_recipients(provider_message_id) WHERE provider_message_id IS NOT NULL;

-- ── Suppression list ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.email_mkt_suppressions (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  email        text        NOT NULL,
  reason       text        NOT NULL DEFAULT 'manual' CHECK (reason IN ('unsubscribed', 'bounced', 'complained', 'manual')),
  campaign_id  uuid        REFERENCES public.email_mkt_campaigns(id) ON DELETE SET NULL,
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, email)
);
CREATE INDEX IF NOT EXISTS email_mkt_suppressions_campaign_idx ON public.email_mkt_suppressions(campaign_id);

-- ── Event log (opens, clicks, provider events) ────────────────────────────
CREATE TABLE IF NOT EXISTS public.email_mkt_events (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  campaign_id   uuid        REFERENCES public.email_mkt_campaigns(id) ON DELETE CASCADE,
  recipient_id  uuid        REFERENCES public.email_mkt_recipients(id) ON DELETE CASCADE,
  type          text        NOT NULL CHECK (type IN ('open', 'click', 'bounce', 'complaint', 'unsubscribe', 'delivered', 'deferred')),
  provider      text,
  url           text,
  detail        text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_mkt_events_user_idx ON public.email_mkt_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS email_mkt_events_campaign_idx ON public.email_mkt_events(campaign_id);
CREATE INDEX IF NOT EXISTS email_mkt_events_recipient_idx ON public.email_mkt_events(recipient_id);

-- ── Claim a batch of due recipients (SKIP LOCKED: concurrent runners never
-- send the same row twice). A row stuck in 'sending' for 15 min is retried.
CREATE OR REPLACE FUNCTION public.email_mkt_claim_batch(p_campaign uuid, p_limit integer)
RETURNS SETOF public.email_mkt_recipients
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  UPDATE email_mkt_recipients r
     SET status = 'sending', attempts = r.attempts + 1, updated_at = now()
   WHERE r.id IN (
     SELECT id FROM email_mkt_recipients
      WHERE campaign_id = p_campaign
        AND ((status = 'queued' AND next_attempt_at <= now())
          OR (status = 'sending' AND updated_at < now() - interval '15 minutes'))
      ORDER BY created_at
      LIMIT GREATEST(1, LEAST(p_limit, 500))
      FOR UPDATE SKIP LOCKED)
  RETURNING r.*;
END;
$$;

-- ── Per-campaign stats for an account (one grouped query) ─────────────────
CREATE OR REPLACE FUNCTION public.email_mkt_campaign_stats(p_owner uuid, p_campaigns uuid[] DEFAULT NULL)
RETURNS TABLE (campaign_id uuid, total bigint, queued bigint, sent bigint, failed bigint, bounced bigint,
               complained bigint, unsubscribed bigint, opened bigint, clicked bigint)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT r.campaign_id,
         count(*),
         count(*) FILTER (WHERE r.status IN ('queued', 'sending')),
         count(*) FILTER (WHERE r.sent_at IS NOT NULL),
         count(*) FILTER (WHERE r.status = 'failed'),
         count(*) FILTER (WHERE r.status = 'bounced'),
         count(*) FILTER (WHERE r.status = 'complained'),
         count(*) FILTER (WHERE r.unsubscribed_at IS NOT NULL),
         count(*) FILTER (WHERE r.opened_at IS NOT NULL),
         count(*) FILTER (WHERE r.clicked_at IS NOT NULL)
    FROM email_mkt_recipients r
   WHERE r.user_id = p_owner
     AND (p_campaigns IS NULL OR r.campaign_id = ANY(p_campaigns))
   GROUP BY r.campaign_id;
$$;

REVOKE ALL ON FUNCTION public.email_mkt_claim_batch(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_mkt_claim_batch(uuid, integer) TO service_role;
REVOKE ALL ON FUNCTION public.email_mkt_campaign_stats(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_mkt_campaign_stats(uuid, uuid[]) TO service_role;

-- ── Lockdown: server-only tables ──────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['email_mkt_settings', 'email_mkt_campaigns', 'email_mkt_recipients',
                           'email_mkt_suppressions', 'email_mkt_events']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
