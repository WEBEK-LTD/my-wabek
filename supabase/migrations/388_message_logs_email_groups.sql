-- 388: Message logs — email marketing and WhatsApp group / Channel sends.
-- Additive and idempotent: safe to run more than once. The app keeps working
-- before it runs (the new Email and Groups & Channels tabs say "not set up yet",
-- the send paths skip the new columns).
--
-- Design: the logs READ the native send tables (no copy of the data):
--   email   email_mkt_recipients   one row per campaign recipient (251)
--           email_mkt_single_sends one row per API / journey email (332, 335)
--           email_mkt_campaigns    campaigns that failed before any recipient existed
--   groups  wa_group_messages      outbound rows: one per group target (252)
--           wa_newsletter_posts    one row per Channel post (252)
-- and the send paths now write a row for every failure too, including the
-- ones that happen before the provider is called (plan, settings, suppression,
-- not a group admin, number disconnected …), with a short reason code in
-- error_code. lib/message-logs/reasons.ts turns codes into plain-language
-- reasons. 389 adds the read views, 390 the indexes.

-- ── Email: campaign recipients ─────────────────────────────────────────────
--   error_code     short code of the last failure (hard_bounce, smtp_auth, …)
--   delivered_at   provider "delivered" event (SendGrid / Mailgun / SES)
--   complained_at  spam complaint (the status also becomes 'complained')
ALTER TABLE public.email_mkt_recipients
  ADD COLUMN IF NOT EXISTS error_code    text,
  ADD COLUMN IF NOT EXISTS delivered_at  timestamptz,
  ADD COLUMN IF NOT EXISTS complained_at timestamptz;

-- ── Email: single sends (API / journeys) ──────────────────────────────────
-- Provider events now update single sends as well (they only reached campaign
-- recipients before).
ALTER TABLE public.email_mkt_single_sends
  ADD COLUMN IF NOT EXISTS error_code      text,
  ADD COLUMN IF NOT EXISTS delivered_at    timestamptz,
  ADD COLUMN IF NOT EXISTS bounced_at      timestamptz,
  ADD COLUMN IF NOT EXISTS complained_at   timestamptz,
  ADD COLUMN IF NOT EXISTS unsubscribed_at timestamptz;

-- A refused API request may have no usable address (contact not found, contact
-- without an email): the failure row stores '' then. 332 required 3–254 chars.
ALTER TABLE public.email_mkt_single_sends DROP CONSTRAINT IF EXISTS email_mkt_single_sends_email_check;
ALTER TABLE public.email_mkt_single_sends ADD CONSTRAINT email_mkt_single_sends_email_check CHECK (char_length(email) <= 320);

-- ── Groups: outbound group messages ───────────────────────────────────────
-- Failed sends are stored as status 'failed' rows (the status already allows
-- it; the group inbox shows them with a "!" mark). The daily group cap only
-- counts rows that were not 'failed'.
ALTER TABLE public.wa_group_messages
  ADD COLUMN IF NOT EXISTS error_code text,
  ADD COLUMN IF NOT EXISTS error      text;

-- ── Channels: posts ───────────────────────────────────────────────────────
ALTER TABLE public.wa_newsletter_posts
  ADD COLUMN IF NOT EXISTS error_code text;
