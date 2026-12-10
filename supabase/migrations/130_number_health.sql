-- 130: Number health, warm-up, send rules, messaging cost, template assistant,
-- best send time and A/B tests (CRM roadmap #44 #45 #50–#54).
-- Additive and idempotent: safe to run more than once. The app keeps working
-- before it runs (every feature reports "not set up" and the campaign sender
-- skips its checks).
--
--  1. plans: allow_number_health / allow_warmup / allow_send_rules (Starter+),
--     allow_template_assistant / allow_messaging_cost / allow_best_send_time /
--     allow_ab_tests (Pro+), max_template_assists_month, max_warmup_numbers.
--     Defaults are set once, when a column is first added (admin edits are kept).
--  2. number_health_state / number_health_events / number_health_alerts
--  3. send_quality_settings (alerts, quiet hours / Ramadan rules, budget)
--  4. number_warmup_plans
--  5. messaging_rates (admin-editable, seeded with Meta's card — verify!) and message_costs
--  6. campaign_send_options / campaign_ab_assignments / campaign_deferred_sends
--  7. template_assist_runs
--  8. Functions: nh_reply_hour_histogram, nh_cost_total, nh_campaign_costs, nh_ab_stats

-- ── 1. Plan columns ─────────────────────────────────────────────────────────
DO $$
DECLARE
  col record;
BEGIN
  FOR col IN
    SELECT * FROM (VALUES
      ('allow_number_health',      'boolean', 'false', ARRAY['starter','pro','business'], 'true'),
      ('allow_warmup',             'boolean', 'false', ARRAY['starter','pro','business'], 'true'),
      ('allow_send_rules',         'boolean', 'false', ARRAY['starter','pro','business'], 'true'),
      ('allow_template_assistant', 'boolean', 'false', ARRAY['pro','business'],           'true'),
      ('allow_messaging_cost',     'boolean', 'false', ARRAY['pro','business'],           'true'),
      ('allow_best_send_time',     'boolean', 'false', ARRAY['pro','business'],           'true'),
      ('allow_ab_tests',           'boolean', 'false', ARRAY['pro','business'],           'true')
    ) AS t(name, typ, def, tiers, val)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = col.name) THEN
      EXECUTE format('ALTER TABLE public.plans ADD COLUMN %I %s NOT NULL DEFAULT %s', col.name, col.typ, col.def);
      EXECUTE format('UPDATE public.plans SET %I = %s WHERE lower(name) = ANY ($1)', col.name, col.val) USING col.tiers;
    END IF;
  END LOOP;

  -- Monthly AI template drafts: Free/Starter 0, Pro 50, Business unlimited (-1).
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'max_template_assists_month') THEN
    ALTER TABLE public.plans ADD COLUMN max_template_assists_month integer NOT NULL DEFAULT 0;
    UPDATE public.plans SET max_template_assists_month = 50 WHERE lower(name) = 'pro';
    UPDATE public.plans SET max_template_assists_month = -1 WHERE lower(name) = 'business';
  END IF;

  -- Numbers with an active warm-up plan: Free 0, Starter 1, Pro 5, Business unlimited (-1).
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'max_warmup_numbers') THEN
    ALTER TABLE public.plans ADD COLUMN max_warmup_numbers integer NOT NULL DEFAULT 0;
    UPDATE public.plans SET max_warmup_numbers = 1 WHERE lower(name) = 'starter';
    UPDATE public.plans SET max_warmup_numbers = 5 WHERE lower(name) = 'pro';
    UPDATE public.plans SET max_warmup_numbers = -1 WHERE lower(name) = 'business';
  END IF;
END $$;

-- ── 2. Number health ────────────────────────────────────────────────────────
-- Current state per number (Cloud API: from the Graph API + webhooks).
CREATE TABLE IF NOT EXISTS public.number_health_state (
  instance_id          uuid PRIMARY KEY REFERENCES public.whatsapp_instances(id) ON DELETE CASCADE,
  user_id              uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  quality_rating       text,          -- GREEN | YELLOW | RED | UNKNOWN
  messaging_limit_tier text,          -- TIER_250 | TIER_1K | … | TIER_UNLIMITED
  number_status        text,          -- CONNECTED | FLAGGED | RESTRICTED | …
  name_status          text,
  throughput_level     text,
  verified_name        text,
  flagged              boolean NOT NULL DEFAULT false,
  restriction          jsonb,         -- account_update restriction / violation / ban info
  last_event           text,
  last_event_at        timestamptz,
  last_checked_at      timestamptz,
  last_error           text,
  web_score            integer,       -- WhatsApp Web numbers: 0–100 send-rate health
  web_stats            jsonb,
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_number_health_state_user ON public.number_health_state (user_id);

-- History (one row per change / event).
CREATE TABLE IF NOT EXISTS public.number_health_events (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instance_id          uuid NOT NULL REFERENCES public.whatsapp_instances(id) ON DELETE CASCADE,
  source               text NOT NULL CHECK (source IN ('graph', 'webhook', 'internal')),
  event                text,
  quality_rating       text,
  messaging_limit_tier text,
  number_status        text,
  web_score            integer,
  details              jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_number_health_events_instance ON public.number_health_events (instance_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_number_health_events_user ON public.number_health_events (user_id, created_at DESC);

-- Alerts sent to the owner (in-app / email / push) — also the cooldown record.
CREATE TABLE IF NOT EXISTS public.number_health_alerts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instance_id uuid REFERENCES public.whatsapp_instances(id) ON DELETE CASCADE,
  kind        text NOT NULL,   -- quality_drop | flagged | restricted | limit_near | tier_down | tier_up | web_score | budget_near | budget_reached
  severity    text NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'critical')),
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  channels    text[] NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  read_at     timestamptz
);
CREATE INDEX IF NOT EXISTS idx_number_health_alerts_user ON public.number_health_alerts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_number_health_alerts_instance ON public.number_health_alerts (instance_id, kind, created_at DESC);

-- ── 3. Settings per account ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.send_quality_settings (
  user_id          uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  alert_in_app     boolean NOT NULL DEFAULT true,
  alert_email      boolean NOT NULL DEFAULT true,
  alert_push       boolean NOT NULL DEFAULT true,
  limit_alert_pct  integer NOT NULL DEFAULT 80 CHECK (limit_alert_pct BETWEEN 50 AND 100),
  web_score_alert  integer NOT NULL DEFAULT 60 CHECK (web_score_alert BETWEEN 0 AND 100),
  rules            jsonb NOT NULL DEFAULT '{}'::jsonb,   -- quiet hours / Ramadan (lib/number-health/send-window.ts)
  rules_enabled    boolean NOT NULL DEFAULT false,       -- apply rules to campaigns by default
  monthly_budget   numeric(12,2),                        -- NULL = no cap
  budget_currency  text NOT NULL DEFAULT 'USD',
  budget_block     boolean NOT NULL DEFAULT true,        -- block template sends when reached
  budget_alert_pct integer NOT NULL DEFAULT 80 CHECK (budget_alert_pct BETWEEN 10 AND 100),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- ── 4. Warm-up plans ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.number_warmup_plans (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instance_id uuid NOT NULL UNIQUE REFERENCES public.whatsapp_instances(id) ON DELETE CASCADE,
  start_date  date NOT NULL,
  days        integer NOT NULL CHECK (days BETWEEN 3 AND 60),
  start_cap   integer NOT NULL CHECK (start_cap > 0),
  target_cap  integer NOT NULL CHECK (target_cap >= start_cap),
  curve       text NOT NULL DEFAULT 'exponential' CHECK (curve IN ('linear', 'exponential')),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'skipped', 'paused')),
  skipped_at  timestamptz,
  skipped_by  uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_number_warmup_plans_user ON public.number_warmup_plans (user_id);

-- ── 5. Messaging cost ───────────────────────────────────────────────────────
-- Meta per-message rates by market and category (platform-wide, admin-editable).
CREATE TABLE IF NOT EXISTS public.messaging_rates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  market     text NOT NULL,
  category   text NOT NULL CHECK (category IN ('marketing', 'utility', 'authentication', 'authentication_international', 'service')),
  price      numeric(10,6) NOT NULL CHECK (price >= 0),
  currency   text NOT NULL DEFAULT 'USD',
  verify     boolean NOT NULL DEFAULT true,   -- seeded value not yet checked against Meta's current card
  notes      text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  UNIQUE (market, category)
);
CREATE INDEX IF NOT EXISTS idx_messaging_rates_updated_by ON public.messaging_rates (updated_by);

-- Seed (USD per delivered message, effective 2025-07-01 — VERIFY against Meta's rate card).
INSERT INTO public.messaging_rates (market, category, price, currency) VALUES
  ('AR', 'marketing', 0.0618, 'USD'),
  ('AR', 'utility', 0.0260, 'USD'),
  ('AR', 'authentication', 0.0260, 'USD'),
  ('AR', 'service', 0.0000, 'USD'),
  ('BR', 'marketing', 0.0625, 'USD'),
  ('BR', 'utility', 0.0068, 'USD'),
  ('BR', 'authentication', 0.0068, 'USD'),
  ('BR', 'service', 0.0000, 'USD'),
  ('CL', 'marketing', 0.0889, 'USD'),
  ('CL', 'utility', 0.0200, 'USD'),
  ('CL', 'authentication', 0.0200, 'USD'),
  ('CL', 'service', 0.0000, 'USD'),
  ('CO', 'marketing', 0.0125, 'USD'),
  ('CO', 'utility', 0.0008, 'USD'),
  ('CO', 'authentication', 0.0008, 'USD'),
  ('CO', 'service', 0.0000, 'USD'),
  ('EG', 'marketing', 0.1073, 'USD'),
  ('EG', 'utility', 0.0036, 'USD'),
  ('EG', 'authentication', 0.0036, 'USD'),
  ('EG', 'authentication_international', 0.0650, 'USD'),
  ('EG', 'service', 0.0000, 'USD'),
  ('FR', 'marketing', 0.0859, 'USD'),
  ('FR', 'utility', 0.0300, 'USD'),
  ('FR', 'authentication', 0.0300, 'USD'),
  ('FR', 'service', 0.0000, 'USD'),
  ('DE', 'marketing', 0.1365, 'USD'),
  ('DE', 'utility', 0.0456, 'USD'),
  ('DE', 'authentication', 0.0636, 'USD'),
  ('DE', 'service', 0.0000, 'USD'),
  ('IN', 'marketing', 0.0107, 'USD'),
  ('IN', 'utility', 0.0014, 'USD'),
  ('IN', 'authentication', 0.0014, 'USD'),
  ('IN', 'authentication_international', 0.0280, 'USD'),
  ('IN', 'service', 0.0000, 'USD'),
  ('ID', 'marketing', 0.0411, 'USD'),
  ('ID', 'utility', 0.0250, 'USD'),
  ('ID', 'authentication', 0.0250, 'USD'),
  ('ID', 'authentication_international', 0.1360, 'USD'),
  ('ID', 'service', 0.0000, 'USD'),
  ('IL', 'marketing', 0.0353, 'USD'),
  ('IL', 'utility', 0.0053, 'USD'),
  ('IL', 'authentication', 0.0053, 'USD'),
  ('IL', 'service', 0.0000, 'USD'),
  ('IT', 'marketing', 0.0691, 'USD'),
  ('IT', 'utility', 0.0300, 'USD'),
  ('IT', 'authentication', 0.0300, 'USD'),
  ('IT', 'service', 0.0000, 'USD'),
  ('MY', 'marketing', 0.0860, 'USD'),
  ('MY', 'utility', 0.0140, 'USD'),
  ('MY', 'authentication', 0.0140, 'USD'),
  ('MY', 'authentication_international', 0.0418, 'USD'),
  ('MY', 'service', 0.0000, 'USD'),
  ('MX', 'marketing', 0.0305, 'USD'),
  ('MX', 'utility', 0.0085, 'USD'),
  ('MX', 'authentication', 0.0085, 'USD'),
  ('MX', 'service', 0.0000, 'USD'),
  ('NL', 'marketing', 0.1597, 'USD'),
  ('NL', 'utility', 0.0500, 'USD'),
  ('NL', 'authentication', 0.0500, 'USD'),
  ('NL', 'service', 0.0000, 'USD'),
  ('NG', 'marketing', 0.0516, 'USD'),
  ('NG', 'utility', 0.0067, 'USD'),
  ('NG', 'authentication', 0.0067, 'USD'),
  ('NG', 'authentication_international', 0.0750, 'USD'),
  ('NG', 'service', 0.0000, 'USD'),
  ('PK', 'marketing', 0.0473, 'USD'),
  ('PK', 'utility', 0.0054, 'USD'),
  ('PK', 'authentication', 0.0054, 'USD'),
  ('PK', 'authentication_international', 0.0750, 'USD'),
  ('PK', 'service', 0.0000, 'USD'),
  ('PE', 'marketing', 0.0703, 'USD'),
  ('PE', 'utility', 0.0200, 'USD'),
  ('PE', 'authentication', 0.0200, 'USD'),
  ('PE', 'service', 0.0000, 'USD'),
  ('RU', 'marketing', 0.0802, 'USD'),
  ('RU', 'utility', 0.0400, 'USD'),
  ('RU', 'authentication', 0.0400, 'USD'),
  ('RU', 'service', 0.0000, 'USD'),
  ('SA', 'marketing', 0.0455, 'USD'),
  ('SA', 'utility', 0.0107, 'USD'),
  ('SA', 'authentication', 0.0107, 'USD'),
  ('SA', 'authentication_international', 0.0598, 'USD'),
  ('SA', 'service', 0.0000, 'USD'),
  ('ZA', 'marketing', 0.0379, 'USD'),
  ('ZA', 'utility', 0.0076, 'USD'),
  ('ZA', 'authentication', 0.0076, 'USD'),
  ('ZA', 'authentication_international', 0.0200, 'USD'),
  ('ZA', 'service', 0.0000, 'USD'),
  ('ES', 'marketing', 0.0615, 'USD'),
  ('ES', 'utility', 0.0200, 'USD'),
  ('ES', 'authentication', 0.0200, 'USD'),
  ('ES', 'service', 0.0000, 'USD'),
  ('TR', 'marketing', 0.0109, 'USD'),
  ('TR', 'utility', 0.0053, 'USD'),
  ('TR', 'authentication', 0.0053, 'USD'),
  ('TR', 'service', 0.0000, 'USD'),
  ('AE', 'marketing', 0.0384, 'USD'),
  ('AE', 'utility', 0.0157, 'USD'),
  ('AE', 'authentication', 0.0157, 'USD'),
  ('AE', 'authentication_international', 0.0598, 'USD'),
  ('AE', 'service', 0.0000, 'USD'),
  ('GB', 'marketing', 0.0529, 'USD'),
  ('GB', 'utility', 0.0220, 'USD'),
  ('GB', 'authentication', 0.0220, 'USD'),
  ('GB', 'service', 0.0000, 'USD'),
  ('NORTH_AMERICA', 'marketing', 0.0250, 'USD'),
  ('NORTH_AMERICA', 'utility', 0.0040, 'USD'),
  ('NORTH_AMERICA', 'authentication', 0.0040, 'USD'),
  ('NORTH_AMERICA', 'service', 0.0000, 'USD'),
  ('REST_OF_AFRICA', 'marketing', 0.0225, 'USD'),
  ('REST_OF_AFRICA', 'utility', 0.0040, 'USD'),
  ('REST_OF_AFRICA', 'authentication', 0.0040, 'USD'),
  ('REST_OF_AFRICA', 'service', 0.0000, 'USD'),
  ('REST_OF_ASIA_PACIFIC', 'marketing', 0.0732, 'USD'),
  ('REST_OF_ASIA_PACIFIC', 'utility', 0.0113, 'USD'),
  ('REST_OF_ASIA_PACIFIC', 'authentication', 0.0113, 'USD'),
  ('REST_OF_ASIA_PACIFIC', 'service', 0.0000, 'USD'),
  ('REST_OF_CEE', 'marketing', 0.0860, 'USD'),
  ('REST_OF_CEE', 'utility', 0.0212, 'USD'),
  ('REST_OF_CEE', 'authentication', 0.0212, 'USD'),
  ('REST_OF_CEE', 'service', 0.0000, 'USD'),
  ('REST_OF_LATAM', 'marketing', 0.0740, 'USD'),
  ('REST_OF_LATAM', 'utility', 0.0113, 'USD'),
  ('REST_OF_LATAM', 'authentication', 0.0113, 'USD'),
  ('REST_OF_LATAM', 'service', 0.0000, 'USD'),
  ('REST_OF_MIDDLE_EAST', 'marketing', 0.0341, 'USD'),
  ('REST_OF_MIDDLE_EAST', 'utility', 0.0091, 'USD'),
  ('REST_OF_MIDDLE_EAST', 'authentication', 0.0091, 'USD'),
  ('REST_OF_MIDDLE_EAST', 'service', 0.0000, 'USD'),
  ('REST_OF_WESTERN_EUROPE', 'marketing', 0.0592, 'USD'),
  ('REST_OF_WESTERN_EUROPE', 'utility', 0.0171, 'USD'),
  ('REST_OF_WESTERN_EUROPE', 'authentication', 0.0171, 'USD'),
  ('REST_OF_WESTERN_EUROPE', 'service', 0.0000, 'USD'),
  ('OTHER', 'marketing', 0.0604, 'USD'),
  ('OTHER', 'utility', 0.0077, 'USD'),
  ('OTHER', 'authentication', 0.0077, 'USD'),
  ('OTHER', 'service', 0.0000, 'USD')
ON CONFLICT (market, category) DO NOTHING;

-- Actual cost per message, from the `pricing` object of Meta status webhooks.
CREATE TABLE IF NOT EXISTS public.message_costs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instance_id   uuid REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  message_id    uuid,
  wa_message_id text NOT NULL,
  campaign_id   uuid REFERENCES public.campaigns(id) ON DELETE SET NULL,
  contact_id    uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  market        text,
  category      text,
  pricing_model text,
  pricing_type  text,
  billable      boolean NOT NULL DEFAULT true,
  amount        numeric(12,6) NOT NULL DEFAULT 0,
  currency      text NOT NULL DEFAULT 'USD',
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, wa_message_id)
);
CREATE INDEX IF NOT EXISTS idx_message_costs_user_created ON public.message_costs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_message_costs_campaign ON public.message_costs (campaign_id) WHERE campaign_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_message_costs_contact ON public.message_costs (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_message_costs_instance ON public.message_costs (instance_id);

-- ── 6. Campaign send options, A/B tests, deferred recipients ───────────────
CREATE TABLE IF NOT EXISTS public.campaign_send_options (
  campaign_id         uuid PRIMARY KEY REFERENCES public.campaigns(id) ON DELETE CASCADE,
  user_id             uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  respect_send_rules  boolean NOT NULL DEFAULT true,    -- quiet hours / Ramadan per recipient
  use_best_time       boolean NOT NULL DEFAULT false,   -- send at each contact's usual reply hour
  ab_enabled          boolean NOT NULL DEFAULT false,
  ab_test_percent     integer NOT NULL DEFAULT 20 CHECK (ab_test_percent BETWEEN 2 AND 50),
  ab_wait_hours       integer NOT NULL DEFAULT 4 CHECK (ab_wait_hours BETWEEN 1 AND 72),
  ab_metric           text NOT NULL DEFAULT 'reply' CHECK (ab_metric IN ('reply', 'click')),
  ab_variant_b        jsonb,          -- { message, template_name, template_language, template_variables }
  ab_state            text CHECK (ab_state IN ('testing', 'waiting', 'decided')),
  ab_test_size        integer,
  ab_winner           text CHECK (ab_winner IN ('A', 'B')),
  ab_results          jsonb,
  ab_decided_at       timestamptz,
  deferred_phase      boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_campaign_send_options_user ON public.campaign_send_options (user_id);

CREATE TABLE IF NOT EXISTS public.campaign_ab_assignments (
  campaign_id   uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  contact_id    uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  variant       text NOT NULL CHECK (variant IN ('A', 'B')),
  phase         text NOT NULL DEFAULT 'test' CHECK (phase IN ('test', 'rollout')),
  wa_message_id text,
  sent_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, contact_id)
);
CREATE INDEX IF NOT EXISTS idx_campaign_ab_assignments_contact ON public.campaign_ab_assignments (contact_id);
CREATE INDEX IF NOT EXISTS idx_campaign_ab_assignments_user ON public.campaign_ab_assignments (user_id);

CREATE TABLE IF NOT EXISTS public.campaign_deferred_sends (
  campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  contact_id  uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  not_before  timestamptz NOT NULL,
  reason      text NOT NULL CHECK (reason IN ('quiet_hours', 'weekend', 'ramadan', 'best_time')),
  done_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, contact_id)
);
CREATE INDEX IF NOT EXISTS idx_campaign_deferred_due ON public.campaign_deferred_sends (campaign_id, not_before) WHERE done_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_campaign_deferred_contact ON public.campaign_deferred_sends (contact_id);
CREATE INDEX IF NOT EXISTS idx_campaign_deferred_user ON public.campaign_deferred_sends (user_id);

-- ── 7. Template assistant runs (monthly quota + history) ───────────────────
CREATE TABLE IF NOT EXISTS public.template_assist_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  actor_id    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  action      text NOT NULL CHECK (action IN ('write', 'improve', 'submit')),
  category    text,
  language    text,
  name        text,
  result      jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_template_assist_runs_user ON public.template_assist_runs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_template_assist_runs_actor ON public.template_assist_runs (actor_id);

-- ── RLS: server-side (service role) only, like the other tables ────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['number_health_state', 'number_health_events', 'number_health_alerts', 'send_quality_settings',
    'number_warmup_plans', 'messaging_rates', 'message_costs', 'campaign_send_options', 'campaign_ab_assignments',
    'campaign_deferred_sends', 'template_assist_runs']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

-- ── 8. Functions ────────────────────────────────────────────────────────────
-- Inbound messages per contact and UTC hour (best send time), last 180 days.
CREATE OR REPLACE FUNCTION public.nh_reply_hour_histogram(p_owner uuid, p_contacts uuid[])
RETURNS TABLE (contact_id uuid, hour integer, n bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT m.contact_id, extract(hour FROM m.created_at AT TIME ZONE 'UTC')::int, count(*)
  FROM public.messages m
  WHERE m.user_id = p_owner AND m.contact_id = ANY (p_contacts)
    AND m.direction = 'inbound' AND m.created_at > now() - interval '180 days'
  GROUP BY 1, 2
$$;

-- Spend since a moment (monthly budget).
CREATE OR REPLACE FUNCTION public.nh_cost_total(p_owner uuid, p_since timestamptz)
RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(sum(amount), 0) FROM public.message_costs WHERE user_id = p_owner AND created_at >= p_since
$$;

-- Spend per campaign / category since a moment.
CREATE OR REPLACE FUNCTION public.nh_campaign_costs(p_owner uuid, p_since timestamptz)
RETURNS TABLE (campaign_id uuid, category text, messages bigint, amount numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT c.campaign_id, c.category, count(*), COALESCE(sum(c.amount), 0)
  FROM public.message_costs c
  WHERE c.user_id = p_owner AND c.created_at >= p_since
  GROUP BY 1, 2
$$;

-- A/B results: per variant, test recipients, those who replied and those who clicked a tracked link after the send.
CREATE OR REPLACE FUNCTION public.nh_ab_stats(p_owner uuid, p_campaign uuid)
RETURNS TABLE (variant text, sent bigint, replies bigint, clicks bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT a.variant,
         count(*),
         count(*) FILTER (WHERE EXISTS (
           SELECT 1 FROM public.messages m
           WHERE m.user_id = p_owner AND m.contact_id = a.contact_id AND m.direction = 'inbound' AND m.created_at > a.sent_at)),
         count(*) FILTER (WHERE EXISTS (
           SELECT 1 FROM public.link_clicks lc
           JOIN public.tracked_links tl ON tl.id = lc.link_id
           JOIN public.contacts ct ON ct.id = a.contact_id
           WHERE tl.user_id = p_owner AND lc.clicked_at > a.sent_at
             AND regexp_replace(COALESCE(lc.contact_phone, ''), '\D', '', 'g') = regexp_replace(COALESCE(ct.phone, ''), '\D', '', 'g')
             AND COALESCE(lc.contact_phone, '') <> ''))
  FROM public.campaign_ab_assignments a
  WHERE a.user_id = p_owner AND a.campaign_id = p_campaign AND a.phase = 'test'
  GROUP BY a.variant
$$;

REVOKE ALL ON FUNCTION public.nh_reply_hour_histogram(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.nh_cost_total(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.nh_campaign_costs(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.nh_ab_stats(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nh_reply_hour_histogram(uuid, uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.nh_cost_total(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.nh_campaign_costs(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.nh_ab_stats(uuid, uuid) TO service_role;
