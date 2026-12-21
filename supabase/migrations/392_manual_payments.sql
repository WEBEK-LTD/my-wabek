-- 392: Manual plan activation (support flow) — payment ledger + reminders.
--
-- An admin activates a paid plan from Admin → Users → (user) → "Activate paid
-- plan" after the customer paid by bank transfer / InstaPay / Vodafone Cash /
-- cash / other. Each activation is one manual_payments row; the user's
-- subscriptions row (source manual: stripe_subscription_id NULL) is created or
-- refreshed with the plan, cycle and period end, and points at its latest
-- payment. Expiry reminders (7 days and 1 day before current_period_end) are
-- recorded in expiry_reminders_sent as '<kind>:<period end date>' so a renewal
-- (new period end) re-arms them.
--
-- Additive and idempotent. Server-only (RLS on, service_role only).

CREATE TABLE IF NOT EXISTS public.manual_payments (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  plan_id           uuid        REFERENCES public.plans(id) ON DELETE SET NULL,
  billing_cycle     text        NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly')),
  period_start      timestamptz NOT NULL DEFAULT now(),
  period_end        timestamptz NOT NULL,
  amount            numeric(12, 2) CHECK (amount IS NULL OR amount >= 0),
  currency          text        CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  method            text        NOT NULL CHECK (method IN ('bank_transfer', 'instapay', 'vodafone_cash', 'cash', 'other')),
  reference         text        CHECK (reference IS NULL OR char_length(reference) <= 200),
  note              text        CHECK (note IS NULL OR char_length(note) <= 1000),
  created_by        uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_manual_payments_user ON public.manual_payments (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_manual_payments_created ON public.manual_payments (created_at DESC);

ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS manual_payment_id uuid REFERENCES public.manual_payments(id) ON DELETE SET NULL;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS payment_method text;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS expiry_reminders_sent text[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_subscriptions_manual_period_end
  ON public.subscriptions (current_period_end) WHERE stripe_subscription_id IS NULL;

ALTER TABLE public.manual_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.manual_payments FROM anon, authenticated;
GRANT ALL ON TABLE public.manual_payments TO service_role;
