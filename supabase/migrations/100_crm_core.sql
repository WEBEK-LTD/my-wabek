-- ============================================================================
-- 100: CRM core — pipelines, stages, deals, deal activity log, plan limits.
--
-- Every row belongs to the account owner (user_id = owner's users.id). Team
-- members act through the API (requireMemberAccess 'crm'); the browser never
-- talks to these tables directly, so RLS is on with no policies (service role
-- only), like the other server-only tables (047 inbox_preferences, 045 …).
--
-- Additive and idempotent: safe to run more than once.
--
-- Plan columns (see docs in lib/crm/plan.ts):
--   allow_crm        boolean  CRM pages and API usable at all
--   max_pipelines    integer  -1 = unlimited
--   max_open_deals   integer  open deals at a time; -1 = unlimited
--   allow_crm_api    boolean  REST /api/v1/crm/* and deal.* webhooks
--     Free      true   1   10   false
--     Starter   true   2   250  false
--     Pro       true   10  5000 true
--     Business  true   -1  -1   true
--   Other (custom) plans get the Starter values.
-- ============================================================================

-- ── Plans ────────────────────────────────────────────────────────────────────
-- Added without defaults first so the tier values below are written once only
-- (a re-run never overwrites what an admin changed afterwards).
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_crm      boolean;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_pipelines  integer;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_open_deals integer;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_crm_api  boolean;

UPDATE public.plans SET allow_crm = COALESCE(allow_crm, true),
  max_pipelines = COALESCE(max_pipelines, 1), max_open_deals = COALESCE(max_open_deals, 10),
  allow_crm_api = COALESCE(allow_crm_api, false)
WHERE name ILIKE 'free' AND (allow_crm IS NULL OR max_pipelines IS NULL OR max_open_deals IS NULL OR allow_crm_api IS NULL);

UPDATE public.plans SET allow_crm = COALESCE(allow_crm, true),
  max_pipelines = COALESCE(max_pipelines, 2), max_open_deals = COALESCE(max_open_deals, 250),
  allow_crm_api = COALESCE(allow_crm_api, false)
WHERE name ILIKE 'starter' AND (allow_crm IS NULL OR max_pipelines IS NULL OR max_open_deals IS NULL OR allow_crm_api IS NULL);

UPDATE public.plans SET allow_crm = COALESCE(allow_crm, true),
  max_pipelines = COALESCE(max_pipelines, 10), max_open_deals = COALESCE(max_open_deals, 5000),
  allow_crm_api = COALESCE(allow_crm_api, true)
WHERE name ILIKE 'pro' AND (allow_crm IS NULL OR max_pipelines IS NULL OR max_open_deals IS NULL OR allow_crm_api IS NULL);

UPDATE public.plans SET allow_crm = COALESCE(allow_crm, true),
  max_pipelines = COALESCE(max_pipelines, -1), max_open_deals = COALESCE(max_open_deals, -1),
  allow_crm_api = COALESCE(allow_crm_api, true)
WHERE name ILIKE 'business' AND (allow_crm IS NULL OR max_pipelines IS NULL OR max_open_deals IS NULL OR allow_crm_api IS NULL);

-- Any other plan: Starter values.
UPDATE public.plans SET allow_crm = COALESCE(allow_crm, true),
  max_pipelines = COALESCE(max_pipelines, 2), max_open_deals = COALESCE(max_open_deals, 250),
  allow_crm_api = COALESCE(allow_crm_api, false)
WHERE allow_crm IS NULL OR max_pipelines IS NULL OR max_open_deals IS NULL OR allow_crm_api IS NULL;

ALTER TABLE public.plans ALTER COLUMN allow_crm      SET DEFAULT true;
ALTER TABLE public.plans ALTER COLUMN max_pipelines  SET DEFAULT 2;
ALTER TABLE public.plans ALTER COLUMN max_open_deals SET DEFAULT 250;
ALTER TABLE public.plans ALTER COLUMN allow_crm_api  SET DEFAULT false;

-- ── Pipelines ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_pipelines (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name        text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  currency    text        NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  is_default  boolean     NOT NULL DEFAULT false,
  position    integer     NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_pipelines_user ON public.crm_pipelines (user_id, position);
-- One default pipeline per account (also stops a double seed on first use).
CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_pipelines_default ON public.crm_pipelines (user_id) WHERE is_default;

-- ── Stages ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_stages (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  pipeline_id  uuid        NOT NULL REFERENCES public.crm_pipelines(id) ON DELETE CASCADE,
  name         text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  position     integer     NOT NULL DEFAULT 0,
  color        text        NOT NULL DEFAULT '#14B8A6' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  probability  integer     NOT NULL DEFAULT 0 CHECK (probability BETWEEN 0 AND 100),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_stages_user ON public.crm_stages (user_id);
CREATE INDEX IF NOT EXISTS idx_crm_stages_pipeline ON public.crm_stages (pipeline_id, position);

-- ── Deals ────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_deals (
  id                  uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid          NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  pipeline_id         uuid          NOT NULL REFERENCES public.crm_pipelines(id) ON DELETE CASCADE,
  stage_id            uuid          NOT NULL REFERENCES public.crm_stages(id),
  title               text          NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  value               numeric(14,2) NOT NULL DEFAULT 0 CHECK (value >= 0),
  currency            text          NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  -- NULL = use the stage's win probability.
  probability         integer       CHECK (probability IS NULL OR probability BETWEEN 0 AND 100),
  expected_close_date date,
  -- Who works the deal: the owner or a team member (users.id).
  owner_member_id     uuid          REFERENCES public.users(id) ON DELETE SET NULL,
  contact_id          uuid          REFERENCES public.contacts(id) ON DELETE SET NULL,
  conversation_id     uuid          REFERENCES public.conversation_assignments(id) ON DELETE SET NULL,
  status              text          NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'won', 'lost')),
  lost_reason         text          CHECK (lost_reason IS NULL OR char_length(lost_reason) <= 500),
  source              text          NOT NULL DEFAULT 'manual' CHECK (char_length(source) BETWEEN 1 AND 40),
  notes               text          CHECK (notes IS NULL OR char_length(notes) <= 10000),
  -- Order inside a stage column (fractional, so a move touches one row).
  position            double precision NOT NULL DEFAULT 0,
  created_by          uuid          REFERENCES public.users(id) ON DELETE SET NULL,
  stage_changed_at    timestamptz   NOT NULL DEFAULT now(),
  closed_at           timestamptz,
  created_at          timestamptz   NOT NULL DEFAULT now(),
  updated_at          timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_deals_user_status ON public.crm_deals (user_id, status);
CREATE INDEX IF NOT EXISTS idx_crm_deals_pipeline_stage ON public.crm_deals (pipeline_id, stage_id, position);
CREATE INDEX IF NOT EXISTS idx_crm_deals_stage ON public.crm_deals (stage_id);
CREATE INDEX IF NOT EXISTS idx_crm_deals_contact ON public.crm_deals (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_deals_conversation ON public.crm_deals (conversation_id) WHERE conversation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_deals_owner_member ON public.crm_deals (owner_member_id) WHERE owner_member_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_deals_created_by ON public.crm_deals (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_deals_user_updated ON public.crm_deals (user_id, updated_at DESC);

-- ── Deal activity log ────────────────────────────────────────────────────────
-- type: created | stage_changed | value_changed | status_changed | owner_changed
--       | updated | note  (data holds from/to values; body holds note text)
CREATE TABLE IF NOT EXISTS public.crm_deal_activities (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  deal_id     uuid        NOT NULL REFERENCES public.crm_deals(id) ON DELETE CASCADE,
  actor_id    uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  type        text        NOT NULL CHECK (char_length(type) BETWEEN 1 AND 40),
  data        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  body        text        CHECK (body IS NULL OR char_length(body) <= 5000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_deal_activities_deal ON public.crm_deal_activities (deal_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_deal_activities_user ON public.crm_deal_activities (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_deal_activities_actor ON public.crm_deal_activities (actor_id) WHERE actor_id IS NOT NULL;

-- ── RLS: server (service role) only ──────────────────────────────────────────
ALTER TABLE public.crm_pipelines       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_stages          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_deals           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_deal_activities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.crm_pipelines, public.crm_stages, public.crm_deals, public.crm_deal_activities FROM anon, authenticated;
GRANT ALL ON TABLE public.crm_pipelines, public.crm_stages, public.crm_deals, public.crm_deal_activities TO service_role;
