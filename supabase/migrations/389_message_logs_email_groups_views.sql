-- 389: Message logs — read views of the Email and Groups & Channels tabs.
-- Idempotent (CREATE OR REPLACE). Needs 388 (new columns).
--
-- Both views are security_invoker (they run with the caller's rights, so the
-- RLS of the underlying tables applies) and are only granted to service_role,
-- like the tables behind them: the API (lib/message-logs/channels-server.ts)
-- reads them server-side and always filters by user_id, then by the member's
-- allowed numbers / contacts.
--
-- One row per send target, newest first on (user_id, created_at):
--   message_log_email   kind  email_recipient | email_single | email_campaign
--                       status queued | sent | delivered | opened | clicked |
--                              bounced | complained | unsubscribed | failed
--   message_log_groups  kind  group_message | channel_post
--                       status pending | sent | delivered | read | failed

DROP VIEW IF EXISTS public.message_log_email;
CREATE VIEW public.message_log_email WITH (security_invoker = true) AS
-- Campaign recipients
SELECT
  r.id, r.user_id, r.created_at,
  'email_recipient'::text                       AS kind,
  'campaign'::text                              AS origin,
  r.campaign_id, c.name                         AS campaign_name, c.subject,
  r.email, r.name, r.contact_id,
  NULL::uuid                                    AS api_key_id,
  NULL::uuid                                    AS journey_id,
  CASE
    WHEN r.status = 'complained' OR r.complained_at IS NOT NULL THEN 'complained'
    WHEN r.status = 'bounced' THEN 'bounced'
    WHEN r.status = 'unsubscribed' THEN 'unsubscribed'
    WHEN r.status IN ('failed', 'skipped') THEN 'failed'
    WHEN r.status IN ('queued', 'sending') AND c.status IN ('failed', 'cancelled') THEN 'failed'
    WHEN r.status IN ('queued', 'sending') THEN 'queued'
    WHEN r.unsubscribed_at IS NOT NULL THEN 'unsubscribed'
    WHEN r.clicked_at IS NOT NULL THEN 'clicked'
    WHEN r.opened_at IS NOT NULL THEN 'opened'
    WHEN r.delivered_at IS NOT NULL THEN 'delivered'
    ELSE 'sent'
  END                                           AS status,
  r.status                                      AS raw_status,
  COALESCE(r.error_code,
    CASE
      WHEN r.status = 'skipped' THEN 'suppressed'
      WHEN r.status IN ('queued', 'sending') AND c.status = 'cancelled' THEN 'campaign_cancelled'
      WHEN r.status IN ('queued', 'sending') AND c.status = 'failed' THEN COALESCE(c.last_error, 'campaign_failed')
      WHEN r.status = 'complained' THEN 'complained'
      WHEN r.status = 'bounced' THEN 'hard_bounce'
    END)                                        AS error_code,
  r.error                                       AS error,
  r.sent_at, r.delivered_at, r.opened_at, r.clicked_at, r.bounced_at, r.complained_at, r.unsubscribed_at,
  r.open_count, r.click_count, r.attempts, r.provider_message_id
FROM public.email_mkt_recipients r
JOIN public.email_mkt_campaigns c ON c.id = r.campaign_id

UNION ALL
-- Single sends: public API, CRM journey steps
SELECT
  s.id, s.user_id, s.created_at,
  'email_single'::text,
  CASE WHEN s.source IN ('api', 'journey') THEN s.source ELSE 'other' END,
  NULL::uuid, NULL::text, s.subject,
  s.email, NULL::text, s.contact_id,
  s.api_key_id, s.journey_id,
  CASE
    WHEN s.complained_at IS NOT NULL THEN 'complained'
    WHEN s.bounced_at IS NOT NULL THEN 'bounced'
    WHEN s.status = 'failed' THEN 'failed'
    WHEN s.status = 'sending' THEN 'queued'
    WHEN s.unsubscribed_at IS NOT NULL THEN 'unsubscribed'
    WHEN s.clicked_at IS NOT NULL THEN 'clicked'
    WHEN s.opened_at IS NOT NULL THEN 'opened'
    WHEN s.delivered_at IS NOT NULL THEN 'delivered'
    ELSE 'sent'
  END,
  s.status,
  COALESCE(s.error_code,
    CASE WHEN s.complained_at IS NOT NULL THEN 'complained' WHEN s.bounced_at IS NOT NULL THEN 'hard_bounce' END),
  s.error,
  s.sent_at, s.delivered_at, s.opened_at, s.clicked_at, s.bounced_at, s.complained_at, s.unsubscribed_at,
  s.open_count, s.click_count, NULL::integer, s.provider_message_id
FROM public.email_mkt_single_sends s

UNION ALL
-- Campaigns that failed before any recipient existed (plan, sending settings)
SELECT
  c.id, c.user_id, COALESCE(c.started_at, c.scheduled_at, c.created_at),
  'email_campaign'::text,
  'campaign'::text,
  c.id, c.name, c.subject,
  ''::text, NULL::text, NULL::uuid,
  NULL::uuid, NULL::uuid,
  'failed'::text,
  c.status,
  COALESCE(c.last_error, 'campaign_failed'),
  c.last_error,
  NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, NULL::timestamptz,
  0, 0, NULL::integer, NULL::text
FROM public.email_mkt_campaigns c
WHERE c.status = 'failed' AND c.total = 0;

DROP VIEW IF EXISTS public.message_log_groups;
CREATE VIEW public.message_log_groups WITH (security_invoker = true) AS
-- Group messages sent by the account (dashboard reply, bulk send job, API)
SELECT
  m.id, m.user_id, m.created_at,
  'group_message'::text                         AS kind,
  'group'::text                                 AS target_type,
  m.group_id                                    AS target_id,
  g.subject                                     AS target_name,
  g.jid                                         AS target_jid,
  m.instance_id,
  left(m.content, 500)                          AS content,
  CASE WHEN m.type = 'text' THEN NULL ELSE m.type END AS media_type,
  m.media_filename,
  m.status,
  m.error_code,
  m.error,
  m.send_id,
  m.sent_by,
  m.wa_message_id
FROM public.wa_group_messages m
JOIN public.wa_groups g ON g.id = m.group_id
WHERE m.direction = 'outbound'

UNION ALL
-- Channel (newsletter) posts
SELECT
  p.id, p.user_id, p.created_at,
  'channel_post'::text,
  'channel'::text,
  p.newsletter_id,
  n.name,
  n.jid,
  n.instance_id,
  left(p.text, 500),
  CASE WHEN p.media_url IS NULL THEN NULL WHEN p.media_mime_type ILIKE 'video/%' THEN 'video' ELSE 'image' END,
  NULL::text,
  p.status,
  p.error_code,
  p.error,
  NULL::uuid,
  p.created_by,
  p.wa_message_id
FROM public.wa_newsletter_posts p
JOIN public.wa_newsletters n ON n.id = p.newsletter_id;

-- Server-only, like the tables behind them.
REVOKE ALL ON TABLE public.message_log_email  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.message_log_groups FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.message_log_email  TO service_role;
GRANT SELECT ON TABLE public.message_log_groups TO service_role;

NOTIFY pgrst, 'reload schema';
