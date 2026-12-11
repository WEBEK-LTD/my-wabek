-- 220: CRM AI — plan gating, account settings, monthly usage metering, job queue
-- (roadmap #84 #85 #86 #87 #88 #89 #93 #94). Additive and idempotent: safe to re-run.
--
-- Every row belongs to the account owner (user_id = owner id). All tables are
-- server-only (RLS on, no anon/authenticated grants) like 170: the app reads
-- and writes them with the service role behind requireMemberAccess.
--
-- The application tolerates this migration not being applied yet: the AI
-- pages show a "not set up yet" state and the inbound hook does nothing.
--
-- Plan columns (defaults written ONLY on the first run, so a re-run never
-- overwrites what an admin changed in /admin/plans; custom plans get nothing):
--
--   allow_ai_agent / max_ai_agent_actions_month   AI sales agent tool actions (#84)   Pro 1500 · Business ∞
--     (agent replies keep counting against the existing max_ai_replies)
--   allow_ai_summary / max_ai_summaries_month     summary + next step (#85)            Starter 50 · Pro 500 · Business ∞
--   allow_ai_auto_summary                         automatic after close (#85)          Pro, Business
--   allow_ai_extraction / max_ai_extractions_month  chat → fields (#86)                Pro 1000 · Business ∞
--   allow_ai_sentiment / max_ai_sentiment_month   sentiment + buying intent (#87)      Pro 2000 · Business ∞
--   allow_ai_transcription / max_ai_transcriptions_month  voice notes (#88)            Starter 100 · Pro 1000 · Business 5000
--   allow_ai_translation / max_ai_translations_month  live translation (#89)           Pro 3000 · Business ∞
--   allow_ai_tone / max_ai_tone_builds_month      "sounds like the owner" (#93)        Business 10
--   allow_ai_coaching / max_ai_coaching_month     reply quality scoring (#94)          Business 3000
--
-- -1 = unlimited, 0 = none. Booleans default to false; the server checks `=== true`.

DO $$
DECLARE first_run boolean;
BEGIN
  first_run := NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'allow_ai_agent');

  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_ai_agent               boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_ai_agent_actions_month   integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_ai_summary             boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_ai_auto_summary        boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_ai_summaries_month       integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_ai_extraction          boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_ai_extractions_month     integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_ai_sentiment           boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_ai_sentiment_month       integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_ai_transcription       boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_ai_transcriptions_month  integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_ai_translation         boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_ai_translations_month    integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_ai_tone                boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_ai_tone_builds_month     integer DEFAULT 0;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_ai_coaching            boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_ai_coaching_month        integer DEFAULT 0;

  IF first_run THEN
    UPDATE public.plans SET
      allow_ai_summary = true, max_ai_summaries_month = 50,
      allow_ai_transcription = true, max_ai_transcriptions_month = 100
    WHERE name ILIKE 'starter';

    UPDATE public.plans SET
      allow_ai_agent = true, max_ai_agent_actions_month = 1500,
      allow_ai_summary = true, allow_ai_auto_summary = true, max_ai_summaries_month = 500,
      allow_ai_extraction = true, max_ai_extractions_month = 1000,
      allow_ai_sentiment = true, max_ai_sentiment_month = 2000,
      allow_ai_transcription = true, max_ai_transcriptions_month = 1000,
      allow_ai_translation = true, max_ai_translations_month = 3000
    WHERE name ILIKE 'pro';

    UPDATE public.plans SET
      allow_ai_agent = true, max_ai_agent_actions_month = -1,
      allow_ai_summary = true, allow_ai_auto_summary = true, max_ai_summaries_month = -1,
      allow_ai_extraction = true, max_ai_extractions_month = -1,
      allow_ai_sentiment = true, max_ai_sentiment_month = -1,
      allow_ai_transcription = true, max_ai_transcriptions_month = 5000,
      allow_ai_translation = true, max_ai_translations_month = -1,
      allow_ai_tone = true, max_ai_tone_builds_month = 10,
      allow_ai_coaching = true, max_ai_coaching_month = 3000
    WHERE name ILIKE 'business';
  END IF;
END $$;

-- ── Account settings (one row per owner; off switch + per-feature toggles) ────
CREATE TABLE IF NOT EXISTS public.ai_crm_settings (
  user_id               uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  enabled               boolean     NOT NULL DEFAULT true,            -- account-wide off switch for every CRM AI feature
  summary_auto          boolean     NOT NULL DEFAULT false,           -- summarize when a conversation is resolved (Pro+)
  extract_mode          text        NOT NULL DEFAULT 'suggest' CHECK (extract_mode IN ('off', 'suggest', 'auto')),
  extract_threshold     numeric(3,2) NOT NULL DEFAULT 0.90 CHECK (extract_threshold BETWEEN 0.50 AND 1.00),
  extract_fields        text[]      NOT NULL DEFAULT '{}',            -- field keys to fill; empty = email + every custom field
  sentiment_enabled     boolean     NOT NULL DEFAULT true,
  sentiment_routing     boolean     NOT NULL DEFAULT true,            -- raise conversation priority on anger / hot leads
  transcription_enabled boolean     NOT NULL DEFAULT true,
  translation_enabled   boolean     NOT NULL DEFAULT true,
  tone_enabled          boolean     NOT NULL DEFAULT false,           -- opt-in (#93)
  coaching_enabled      boolean     NOT NULL DEFAULT false,
  coaching_daily_cap    integer     NOT NULL DEFAULT 200 CHECK (coaching_daily_cap BETWEEN 0 AND 5000),
  updated_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

-- ── Monthly usage per feature (quota + token metering) ──────────────────────
CREATE TABLE IF NOT EXISTS public.ai_usage_monthly (
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  month          date        NOT NULL,                                -- first day of the month (UTC)
  feature        text        NOT NULL,
  used           integer     NOT NULL DEFAULT 0,
  input_tokens   bigint      NOT NULL DEFAULT 0,
  output_tokens  bigint      NOT NULL DEFAULT 0,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, month, feature)
);

-- Atomically consumes `p_amount` units of `p_feature` this month when the
-- plan's limit allows it (-1 = unlimited, 0 = none). True when consumed.
CREATE OR REPLACE FUNCTION public.ai_consume_quota(p_user uuid, p_feature text, p_limit integer, p_amount integer DEFAULT 1)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m date := date_trunc('month', timezone('UTC', now()))::date;
DECLARE ok boolean;
BEGIN
  IF p_limit = 0 OR p_amount < 1 THEN RETURN false; END IF;
  INSERT INTO public.ai_usage_monthly (user_id, month, feature, used) VALUES (p_user, m, p_feature, 0)
    ON CONFLICT (user_id, month, feature) DO NOTHING;
  UPDATE public.ai_usage_monthly SET used = used + p_amount, updated_at = now()
   WHERE user_id = p_user AND month = m AND feature = p_feature
     AND (p_limit < 0 OR used + p_amount <= p_limit)
  RETURNING true INTO ok;
  RETURN coalesce(ok, false);
END $$;

CREATE OR REPLACE FUNCTION public.ai_add_tokens(p_user uuid, p_feature text, p_in integer, p_out integer)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.ai_usage_monthly (user_id, month, feature, input_tokens, output_tokens)
  VALUES (p_user, date_trunc('month', timezone('UTC', now()))::date, p_feature, greatest(p_in, 0), greatest(p_out, 0))
  ON CONFLICT (user_id, month, feature) DO UPDATE
    SET input_tokens = public.ai_usage_monthly.input_tokens + greatest(p_in, 0),
        output_tokens = public.ai_usage_monthly.output_tokens + greatest(p_out, 0),
        updated_at = now();
$$;

REVOKE ALL ON FUNCTION public.ai_consume_quota(uuid, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_add_tokens(uuid, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_consume_quota(uuid, text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_add_tokens(uuid, text, integer, integer) TO service_role;

-- ── Background jobs (transcription, analysis, summaries, scoring) ───────────
CREATE TABLE IF NOT EXISTS public.ai_jobs (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind        text        NOT NULL CHECK (kind IN ('transcribe', 'analyze', 'summary', 'score_reply', 'tone_build')),
  dedupe_key  text,
  payload     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  status      text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed', 'skipped')),
  run_at      timestamptz NOT NULL DEFAULT now(),
  attempts    integer     NOT NULL DEFAULT 0,
  last_error  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_jobs_due ON public.ai_jobs (status, run_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_ai_jobs_user ON public.ai_jobs (user_id, created_at DESC);
-- One pending job per (account, kind, key): repeated inbound messages extend, not multiply.
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_jobs_pending ON public.ai_jobs (user_id, kind, dedupe_key)
  WHERE status = 'pending' AND dedupe_key IS NOT NULL;

-- ── Lockdown: server-only tables ──────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_crm_settings', 'ai_usage_monthly', 'ai_jobs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
