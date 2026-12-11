-- ============================================================================
-- 202: Sales goals, commission plans and commission payouts (#43).
--
-- sales_goals: a target for one member (scope 'member', member_id set) or the
-- whole team (scope 'team') over a period, on one metric:
--   revenue (won deal value, report currency) · deals_won · messages_sent
--   · conversations (contacts replied to) · new_leads (deals created)
-- commission_plans: how a member earns on won deals (rules validated by
-- lib/reports/core/commission.ts):
--   percent   { "rate": 5 }
--   tiered    { "mode": "marginal" | "flat", "tiers": [{ "from": 0, "rate": 3 }, { "from": 10000, "rate": 5 }] }
--   product   { "rate": 2, "products": [{ "product_id": "…", "rate": 8 } | { "product_id": "…", "fixed": 15 }] }
-- commission_payouts: a statement marked as paid (snapshot of the lines).
-- Additive and idempotent.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.sales_goals (
  id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid          NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name          text          CHECK (name IS NULL OR char_length(name) <= 80),
  scope         text          NOT NULL CHECK (scope IN ('member', 'team')),
  member_id     uuid          REFERENCES public.users(id) ON DELETE CASCADE,
  metric        text          NOT NULL CHECK (metric IN ('revenue', 'deals_won', 'messages_sent', 'conversations', 'new_leads')),
  period        text          NOT NULL CHECK (period IN ('week', 'month', 'quarter', 'year', 'custom')),
  period_start  date          NOT NULL,
  period_end    date          NOT NULL,
  target        numeric(14,2) NOT NULL CHECK (target > 0),
  currency      text          CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  created_by    uuid          REFERENCES public.users(id) ON DELETE SET NULL,
  created_at    timestamptz   NOT NULL DEFAULT now(),
  updated_at    timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT sales_goals_period_chk CHECK (period_end >= period_start),
  CONSTRAINT sales_goals_scope_chk CHECK ((scope = 'member') = (member_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_sales_goals_user_period ON public.sales_goals (user_id, period_end DESC);
CREATE INDEX IF NOT EXISTS idx_sales_goals_member ON public.sales_goals (member_id) WHERE member_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_goals_created_by ON public.sales_goals (created_by) WHERE created_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.commission_plans (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name          text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  kind          text        NOT NULL CHECK (kind IN ('percent', 'tiered', 'product')),
  rules         jsonb       NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(rules) = 'object'),
  -- Empty = every member.
  member_ids    uuid[]      NOT NULL DEFAULT ARRAY[]::uuid[],
  is_active     boolean     NOT NULL DEFAULT true,
  created_by    uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_commission_plans_user ON public.commission_plans (user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_commission_plans_created_by ON public.commission_plans (created_by) WHERE created_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.commission_payouts (
  id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid          NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  member_id     uuid          NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  period_start  date          NOT NULL,
  period_end    date          NOT NULL,
  amount        numeric(14,2) NOT NULL CHECK (amount >= 0),
  currency      text          NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  lines         jsonb         NOT NULL DEFAULT '[]'::jsonb,
  note          text          CHECK (note IS NULL OR char_length(note) <= 300),
  paid_at       timestamptz   NOT NULL DEFAULT now(),
  paid_by       uuid          REFERENCES public.users(id) ON DELETE SET NULL,
  created_at    timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT commission_payouts_period_chk CHECK (period_end >= period_start)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_commission_payouts_period ON public.commission_payouts (user_id, member_id, period_start, period_end);
CREATE INDEX IF NOT EXISTS idx_commission_payouts_member ON public.commission_payouts (member_id);
CREATE INDEX IF NOT EXISTS idx_commission_payouts_paid_by ON public.commission_payouts (paid_by) WHERE paid_by IS NOT NULL;

ALTER TABLE public.sales_goals        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commission_plans   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commission_payouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sales_goals, public.commission_plans, public.commission_payouts FROM anon, authenticated;
GRANT ALL ON TABLE public.sales_goals, public.commission_plans, public.commission_payouts TO service_role;
