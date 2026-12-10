-- 184: CRM growth — ready-made automatic campaigns (roadmap #35):
-- birthday, renewal reminder, win-back. Additive, idempotent.
--
-- auto_campaigns       one row per (account, kind): on/off + config JSON
--                      (templates per language, days, send hour, coupon…)
-- auto_campaign_sends  one row per contact per period (period_key, e.g. the
--                      birthday year or the renewal date): the unique key makes
--                      the daily runner idempotent.

CREATE TABLE IF NOT EXISTS public.auto_campaigns (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind         text        NOT NULL CHECK (kind IN ('birthday', 'renewal', 'winback')),
  enabled      boolean     NOT NULL DEFAULT false,
  config       jsonb       NOT NULL DEFAULT '{}'::jsonb,
  last_run_at  timestamptz,
  last_run_sent integer    NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS auto_campaigns_user_kind_key ON public.auto_campaigns (user_id, kind);
CREATE INDEX IF NOT EXISTS auto_campaigns_enabled_idx ON public.auto_campaigns (enabled) WHERE enabled = true;

CREATE TABLE IF NOT EXISTS public.auto_campaign_sends (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  campaign_id  uuid        NOT NULL REFERENCES public.auto_campaigns(id) ON DELETE CASCADE,
  contact_id   uuid,                               -- contacts.id (no FK)
  phone        text        NOT NULL,
  period_key   text        NOT NULL,
  status       text        NOT NULL DEFAULT 'sent' CHECK (status IN ('sending', 'sent', 'failed', 'skipped')),
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS auto_campaign_sends_once_key ON public.auto_campaign_sends (campaign_id, phone, period_key);
CREATE INDEX IF NOT EXISTS auto_campaign_sends_user_idx ON public.auto_campaign_sends (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS auto_campaign_sends_campaign_idx ON public.auto_campaign_sends (campaign_id, created_at DESC);

ALTER TABLE public.auto_campaigns      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auto_campaign_sends ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.auto_campaigns, public.auto_campaign_sends FROM anon, authenticated;
GRANT ALL ON TABLE public.auto_campaigns, public.auto_campaign_sends TO service_role;
