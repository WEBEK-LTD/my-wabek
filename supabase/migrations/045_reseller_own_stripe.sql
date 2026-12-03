-- 045: Resellers charge their customers with their OWN Stripe keys
-- (additive, idempotent — safe to re-run).
--
-- The app keeps working before this runs: own keys are then never active
-- (customers keep Connect / platform billing) and the reseller's "Payments —
-- your Stripe account" card answers `migration_required`.
--
--  1. reseller_profiles: status of the reseller's own Stripe keys. The keys
--     themselves stay in the 007 columns own_stripe_secret_key /
--     own_stripe_webhook_secret (now AES-256-GCM encrypted by the app, see
--     lib/secret-box.ts) and own_stripe_publishable_key.
--       own_stripe_webhook_token        random public id in the webhook URL
--                                       /api/reseller/stripe-webhook/<token>
--       own_stripe_verified_at          last successful live test of the key
--       own_stripe_account_id / _name / _country / _livemode   from that test
--       own_stripe_webhook_verified_at  first correctly signed event received
--  2. reseller_customers: the customer's Stripe customer id on the reseller's
--     own account (one per reseller + user).
--  3. Subscriptions billed this way are stored in subscriptions with
--     stripe_subscription_id = 'rs:<reseller user id>:<sub_id>' — no schema
--     change; an index helps the per-reseller lookups (LIKE 'rs:<id>:%').
--
-- Webhook idempotency reuses processed_stripe_events (027/028), keyed
-- 'rs:<reseller user id>:<evt_id>'.

-- ── 1. reseller_profiles ─────────────────────────────────────────────────────
ALTER TABLE public.reseller_profiles ADD COLUMN IF NOT EXISTS own_stripe_webhook_token       text;
ALTER TABLE public.reseller_profiles ADD COLUMN IF NOT EXISTS own_stripe_verified_at         timestamptz;
ALTER TABLE public.reseller_profiles ADD COLUMN IF NOT EXISTS own_stripe_account_id          text;
ALTER TABLE public.reseller_profiles ADD COLUMN IF NOT EXISTS own_stripe_account_name        text;
ALTER TABLE public.reseller_profiles ADD COLUMN IF NOT EXISTS own_stripe_account_country     text;
ALTER TABLE public.reseller_profiles ADD COLUMN IF NOT EXISTS own_stripe_livemode            boolean;
ALTER TABLE public.reseller_profiles ADD COLUMN IF NOT EXISTS own_stripe_webhook_verified_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS reseller_profiles_own_stripe_webhook_token_key
  ON public.reseller_profiles (own_stripe_webhook_token)
  WHERE own_stripe_webhook_token IS NOT NULL;

-- ── 2. reseller_customers ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.reseller_customers (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  reseller_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  stripe_customer_id text        NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.reseller_customers ADD COLUMN IF NOT EXISTS stripe_customer_id text;
ALTER TABLE public.reseller_customers ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.reseller_customers ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS reseller_customers_reseller_user_key ON public.reseller_customers (reseller_id, user_id);
CREATE INDEX IF NOT EXISTS reseller_customers_user_idx ON public.reseller_customers (user_id);

-- Same lockdown as 026/030/035/036/039: server-only table (the app uses the
-- service-role key; anon / authenticated get nothing through PostgREST).
ALTER TABLE public.reseller_customers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.reseller_customers FROM anon, authenticated;
GRANT ALL ON TABLE public.reseller_customers TO service_role;

-- ── 3. subscriptions: per-reseller lookups of 'rs:' ids ──────────────────────
CREATE INDEX IF NOT EXISTS subscriptions_stripe_sub_pattern_idx
  ON public.subscriptions (stripe_subscription_id text_pattern_ops);
