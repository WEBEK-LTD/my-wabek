-- 310: CRM voice & video — shared core (roadmap #122 AI voice bot, #123 personalised
-- AI videos). Additive and idempotent: safe to re-run.
--
-- Both features are provider-backed and cost money per use, so:
--   * they are OFF per account until the owner enables them after seeing a cost
--     estimate (voice_video_settings.*_enabled + *_cost_ack);
--   * usage is metered per calendar month (vv_usage) against the plan quota and
--     the account's own (lower) cap, through vv_reserve_usage() which never
--     grants more than the cap, even with parallel requests.
--
-- Provider keys (Twilio, Vonage, Deepgram, ElevenLabs, HeyGen, D-ID, Synthesia)
-- belong to the account and are stored encrypted (lib/secret-box.ts AES-GCM).
-- Every table is server-only (RLS on, no anon/authenticated grants) like
-- 026/030/170: the app uses the service role behind requireMemberAccess.

-- ── Plan gating (seeded only on the first run) ──────────────────────────────────
--   allow_voice_bot          AI voice bot answering phone calls (#122)  Business
--   max_voice_numbers        connected phone numbers                     Business 2
--   max_voice_minutes_month  bot call minutes per month                  Business 500
--   allow_ai_videos          personalised AI videos (#123)               Business
--   max_ai_videos_month      generated videos per month                  Business 300
-- Booleans default to false so a custom plan never gets them by accident; the
-- server checks `=== true` (lib/voice-video/plan.ts). Free, Starter and Pro get
-- nothing (a lower tier never gets more than a higher one).
DO $$
DECLARE first_run boolean;
BEGIN
  first_run := NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'allow_voice_bot');

  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_voice_bot         boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_voice_numbers       integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_voice_minutes_month integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_ai_videos         boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_ai_videos_month     integer DEFAULT 0;

  IF first_run THEN
    UPDATE public.plans SET
      allow_voice_bot = true, max_voice_numbers = 2, max_voice_minutes_month = 500,
      allow_ai_videos = true, max_ai_videos_month = 300
    WHERE name ILIKE 'business';
  END IF;
END $$;

-- ── Account settings ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.voice_video_settings (
  user_id                  uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  voice_enabled            boolean     NOT NULL DEFAULT false,
  voice_enabled_at         timestamptz,
  voice_enabled_by         uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  voice_cost_ack           jsonb,      -- the estimate shown when it was enabled
  voice_minutes_cap        integer     CHECK (voice_minutes_cap IS NULL OR voice_minutes_cap >= 0), -- null = plan quota
  video_enabled            boolean     NOT NULL DEFAULT false,
  video_enabled_at         timestamptz,
  video_enabled_by         uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  video_cost_ack           jsonb,
  videos_cap               integer     CHECK (videos_cap IS NULL OR videos_cap >= 0),
  cost_rates               jsonb       NOT NULL DEFAULT '{}'::jsonb, -- per-unit price overrides (USD)
  alert_pct                integer     NOT NULL DEFAULT 80 CHECK (alert_pct BETWEEN 10 AND 100),
  alerts_sent              jsonb       NOT NULL DEFAULT '{}'::jsonb, -- {"voice_minutes":"2026-12", ...}
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vv_settings_voice_by ON public.voice_video_settings (voice_enabled_by);
CREATE INDEX IF NOT EXISTS idx_vv_settings_video_by ON public.voice_video_settings (video_enabled_by);

-- ── Provider credentials (account keys, encrypted) ──────────────────────────────
CREATE TABLE IF NOT EXISTS public.voice_video_credentials (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  provider        text        NOT NULL CHECK (provider IN ('twilio','vonage','deepgram','elevenlabs','heygen','did','synthesia')),
  secret          text        NOT NULL,                 -- enc:v1:… JSON of the secret fields
  public_meta     jsonb       NOT NULL DEFAULT '{}'::jsonb, -- account sid / application id / last4 (never secrets)
  status          text        NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified','ok','error')),
  last_checked_at timestamptz,
  last_error      text,
  created_by      uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, provider)
);
CREATE INDEX IF NOT EXISTS idx_vv_credentials_created_by ON public.voice_video_credentials (created_by);

-- ── Monthly usage ledger ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.vv_usage (
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  month       date        NOT NULL,             -- first day of the month (UTC)
  kind        text        NOT NULL CHECK (kind IN ('voice_minutes','videos')),
  quantity    numeric(12,2) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  cost_estimate numeric(12,4) NOT NULL DEFAULT 0,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, month, kind)
);

-- Atomically adds up to p_qty units under p_cap (-1 = no cap) and returns the
-- quantity granted (0..p_qty). p_partial = false → all or nothing.
-- A negative p_qty releases units (never below 0) and returns the change.
CREATE OR REPLACE FUNCTION public.vv_reserve_usage(
  p_user uuid, p_month date, p_kind text, p_qty numeric, p_cap numeric, p_partial boolean DEFAULT false, p_cost numeric DEFAULT 0
) RETURNS numeric
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE cur numeric; granted numeric;
BEGIN
  INSERT INTO public.vv_usage (user_id, month, kind) VALUES (p_user, p_month, p_kind)
  ON CONFLICT (user_id, month, kind) DO NOTHING;
  SELECT quantity INTO cur FROM public.vv_usage
   WHERE user_id = p_user AND month = p_month AND kind = p_kind FOR UPDATE;
  IF p_qty < 0 THEN
    granted := GREATEST(p_qty, -cur);
  ELSIF p_cap IS NULL OR p_cap < 0 THEN
    granted := p_qty;
  ELSE
    granted := LEAST(p_qty, GREATEST(p_cap - cur, 0));
    IF NOT p_partial AND granted < p_qty THEN granted := 0; END IF;
  END IF;
  IF granted <> 0 OR p_cost <> 0 THEN
    UPDATE public.vv_usage
       SET quantity = quantity + granted,
           cost_estimate = GREATEST(cost_estimate + CASE WHEN p_qty = 0 THEN 0 ELSE p_cost * (granted / p_qty) END, 0),
           updated_at = now()
     WHERE user_id = p_user AND month = p_month AND kind = p_kind;
  END IF;
  RETURN granted;
END $$;
REVOKE ALL ON FUNCTION public.vv_reserve_usage(uuid, date, text, numeric, numeric, boolean, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vv_reserve_usage(uuid, date, text, numeric, numeric, boolean, numeric) TO service_role;

-- ── Lockdown: server-only tables ──────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['voice_video_settings','voice_video_credentials','vv_usage'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
