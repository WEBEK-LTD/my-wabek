-- ============================================================================
-- 200: CRM reports — account report settings, per-person subscriptions to the
-- weekly report (#41) and the morning brief (#42), and a delivery log.
--
-- Every row belongs to the account owner (user_id = owner's users.id). Team
-- members act through the API (requireMemberAccess 'reports'); the browser
-- never reads these tables directly, so RLS is on with no policies (service
-- role only), like the other CRM tables (100, 110, 170 …).
--
-- Additive and idempotent: safe to run more than once.
-- ============================================================================

-- ── Account settings (one row per account) ───────────────────────────────────
CREATE TABLE IF NOT EXISTS public.report_settings (
  user_id                 uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  -- Currency the reports convert to (NULL = commerce base currency, else USD).
  report_currency         text        CHECK (report_currency IS NULL OR report_currency ~ '^[A-Z]{3}$'),
  -- WhatsApp number that sends the weekly report / morning brief (NULL = first connected).
  instance_id             uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  -- Approved Meta templates (Cloud API, outside the 24 h window). Bodies: see lib/reports/messages.ts.
  weekly_template_name    text        CHECK (weekly_template_name IS NULL OR weekly_template_name ~ '^[a-z0-9_]{1,512}$'),
  weekly_template_lang    text        CHECK (weekly_template_lang IS NULL OR char_length(weekly_template_lang) BETWEEN 2 AND 15),
  brief_template_name     text        CHECK (brief_template_name IS NULL OR brief_template_name ~ '^[a-z0-9_]{1,512}$'),
  brief_template_lang     text        CHECK (brief_template_lang IS NULL OR char_length(brief_template_lang) BETWEEN 2 AND 15),
  -- "Unanswered" = last inbound older than this many minutes without a reply.
  unanswered_after_min    integer     NOT NULL DEFAULT 60 CHECK (unanswered_after_min BETWEEN 5 AND 10080),
  -- Hot lead = lead score at or above this.
  hot_lead_score          integer     NOT NULL DEFAULT 60 CHECK (hot_lead_score BETWEEN 1 AND 100),
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_report_settings_instance ON public.report_settings (instance_id) WHERE instance_id IS NOT NULL;

-- ── Subscriptions (one per person and kind) ──────────────────────────────────
-- member_id = the person who receives it: the owner (= user_id) or a team member.
-- kind: weekly = weekly report (owner / managers) · brief = morning brief.
CREATE TABLE IF NOT EXISTS public.report_subscriptions (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  member_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind             text        NOT NULL CHECK (kind IN ('weekly', 'brief')),
  enabled          boolean     NOT NULL DEFAULT false,
  -- in_app · push · email · whatsapp
  channels         text[]      NOT NULL DEFAULT ARRAY['in_app']::text[],
  -- 0 = Sunday … 6 = Saturday (weekly only)
  day_of_week      smallint    NOT NULL DEFAULT 1 CHECK (day_of_week BETWEEN 0 AND 6),
  hour             smallint    NOT NULL DEFAULT 8 CHECK (hour BETWEEN 0 AND 23),
  timezone         text        CHECK (timezone IS NULL OR char_length(timezone) BETWEEN 1 AND 64),
  language         text        CHECK (language IS NULL OR language IN ('en', 'ar', 'fr', 'tr')),
  -- The person's own WhatsApp number (digits, international format).
  phone            text        CHECK (phone IS NULL OR phone ~ '^[0-9]{7,15}$'),
  -- Idempotency: the period last delivered (weekly: Monday date; brief: local date).
  last_period_key  text,
  last_sent_at     timestamptz,
  last_error       text        CHECK (last_error IS NULL OR char_length(last_error) <= 300),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT report_subscriptions_channels_chk CHECK (channels <@ ARRAY['in_app', 'push', 'email', 'whatsapp']::text[])
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_report_subscriptions ON public.report_subscriptions (user_id, member_id, kind);
CREATE INDEX IF NOT EXISTS idx_report_subscriptions_member ON public.report_subscriptions (member_id);
CREATE INDEX IF NOT EXISTS idx_report_subscriptions_due ON public.report_subscriptions (kind, hour) WHERE enabled;

-- ── Delivery log ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.report_deliveries (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  member_id    uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  kind         text        NOT NULL CHECK (kind IN ('weekly', 'brief')),
  period_key   text        NOT NULL CHECK (char_length(period_key) BETWEEN 1 AND 40),
  channel      text        NOT NULL CHECK (channel IN ('in_app', 'push', 'email', 'whatsapp')),
  status       text        NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
  error        text        CHECK (error IS NULL OR char_length(error) <= 300),
  summary      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_report_deliveries ON public.report_deliveries (user_id, member_id, kind, period_key, channel);
CREATE INDEX IF NOT EXISTS idx_report_deliveries_user ON public.report_deliveries (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_report_deliveries_member ON public.report_deliveries (member_id) WHERE member_id IS NOT NULL;

-- ── Velocity: when a deal entered its stage is crm_deal_activities
-- (type = 'stage_changed'); this index serves the stage-history scan.
CREATE INDEX IF NOT EXISTS idx_crm_deal_activities_user_type ON public.crm_deal_activities (user_id, type, created_at);

-- ── RLS: server (service role) only ──────────────────────────────────────────
ALTER TABLE public.report_settings      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_deliveries    ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.report_settings, public.report_subscriptions, public.report_deliveries FROM anon, authenticated;
GRANT ALL ON TABLE public.report_settings, public.report_subscriptions, public.report_deliveries TO service_role;
