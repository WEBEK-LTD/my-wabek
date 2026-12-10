-- 181: CRM growth — coupons and loyalty points over WhatsApp (roadmap #69).
-- Additive, idempotent. Rows belong to the account owner (user_id).
--
-- coupons             codes (percent / fixed), usage limits, expiry
-- coupon_redemptions  one row per use (order reference, discount given)
-- loyalty_accounts    points balance per customer (phone, normalised digits)
-- loyalty_transactions ledger: earn / redeem / adjust / referral / signup
-- loyalty_rewards     catalogue of rewards redeemable with points

CREATE TABLE IF NOT EXISTS public.coupons (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  code               text        NOT NULL,
  description        text,
  discount_type      text        NOT NULL DEFAULT 'percent' CHECK (discount_type IN ('percent', 'fixed')),
  discount_value     numeric(14,2) NOT NULL DEFAULT 0,
  currency           text,
  min_order          numeric(14,2) NOT NULL DEFAULT 0,
  max_redemptions    integer,                     -- null = unlimited
  per_customer_limit integer,                     -- null = unlimited
  redemptions_count  integer     NOT NULL DEFAULT 0,
  starts_at          timestamptz,
  expires_at         timestamptz,
  is_active          boolean     NOT NULL DEFAULT true,
  source             text        NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'reward', 'referral', 'campaign')),
  phone              text,                        -- personal codes (rewards / referrals): only this customer
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS coupons_user_code_key ON public.coupons (user_id, upper(code));
CREATE INDEX IF NOT EXISTS coupons_user_created_idx ON public.coupons (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.coupon_redemptions (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id        uuid        NOT NULL REFERENCES public.coupons(id) ON DELETE CASCADE,
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  phone            text,
  order_ref        text,
  order_amount     numeric(14,2),
  discount_amount  numeric(14,2),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS coupon_redemptions_coupon_idx ON public.coupon_redemptions (coupon_id, created_at DESC);
CREATE INDEX IF NOT EXISTS coupon_redemptions_user_idx ON public.coupon_redemptions (user_id, phone);
CREATE UNIQUE INDEX IF NOT EXISTS coupon_redemptions_order_key ON public.coupon_redemptions (coupon_id, order_ref) WHERE order_ref IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.loyalty_accounts (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  phone           text        NOT NULL,
  name            text,
  contact_id      uuid,                           -- contacts.id when known (no FK)
  points_balance  integer     NOT NULL DEFAULT 0,
  lifetime_points integer     NOT NULL DEFAULT 0,
  total_spent     numeric(14,2) NOT NULL DEFAULT 0,
  orders_count    integer     NOT NULL DEFAULT 0,
  last_order_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS loyalty_accounts_user_phone_key ON public.loyalty_accounts (user_id, phone);
CREATE INDEX IF NOT EXISTS loyalty_accounts_user_balance_idx ON public.loyalty_accounts (user_id, points_balance DESC);
CREATE INDEX IF NOT EXISTS loyalty_accounts_contact_idx ON public.loyalty_accounts (contact_id) WHERE contact_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.loyalty_rewards (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name            text        NOT NULL,
  description     text,
  points_cost     integer     NOT NULL CHECK (points_cost > 0),
  discount_type   text        NOT NULL DEFAULT 'fixed' CHECK (discount_type IN ('percent', 'fixed')),
  discount_value  numeric(14,2) NOT NULL DEFAULT 0,
  valid_days      integer     NOT NULL DEFAULT 30,
  is_active       boolean     NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS loyalty_rewards_user_idx ON public.loyalty_rewards (user_id, points_cost);

CREATE TABLE IF NOT EXISTS public.loyalty_transactions (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  account_id   uuid        NOT NULL REFERENCES public.loyalty_accounts(id) ON DELETE CASCADE,
  kind         text        NOT NULL CHECK (kind IN ('earn', 'redeem', 'adjust', 'referral', 'signup', 'expire')),
  points       integer     NOT NULL,             -- signed: + earned, - spent
  order_ref    text,
  amount       numeric(14,2),
  reward_id    uuid,                             -- loyalty_rewards.id (no FK: reward may be deleted)
  coupon_id    uuid,                             -- coupon issued for a redemption (no FK)
  note         text,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS loyalty_tx_account_idx ON public.loyalty_transactions (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS loyalty_tx_user_idx ON public.loyalty_transactions (user_id, created_at DESC);
-- An order earns points once, whatever the number of webhook retries.
CREATE UNIQUE INDEX IF NOT EXISTS loyalty_tx_earn_order_key ON public.loyalty_transactions (user_id, order_ref) WHERE kind = 'earn' AND order_ref IS NOT NULL;

-- Atomic balance change (no lost updates between concurrent webhooks).
CREATE OR REPLACE FUNCTION public.loyalty_apply_points(p_account uuid, p_points integer, p_spent numeric DEFAULT 0, p_order boolean DEFAULT false)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE new_balance integer;
BEGIN
  UPDATE public.loyalty_accounts
     SET points_balance  = points_balance + p_points,
         lifetime_points = lifetime_points + GREATEST(p_points, 0),
         total_spent     = total_spent + COALESCE(p_spent, 0),
         orders_count    = orders_count + CASE WHEN p_order THEN 1 ELSE 0 END,
         last_order_at   = CASE WHEN p_order THEN now() ELSE last_order_at END,
         updated_at      = now()
   WHERE id = p_account AND points_balance + p_points >= 0
  RETURNING points_balance INTO new_balance;
  RETURN new_balance; -- NULL when the balance would go negative
END $$;
REVOKE ALL ON FUNCTION public.loyalty_apply_points(uuid, integer, numeric, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.loyalty_apply_points(uuid, integer, numeric, boolean) TO service_role;

-- Atomic coupon use: increments only while under max_redemptions.
CREATE OR REPLACE FUNCTION public.coupon_claim(p_coupon uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ok boolean;
BEGIN
  UPDATE public.coupons SET redemptions_count = redemptions_count + 1, updated_at = now()
   WHERE id = p_coupon AND (max_redemptions IS NULL OR redemptions_count < max_redemptions)
  RETURNING true INTO ok;
  RETURN COALESCE(ok, false);
END $$;
REVOKE ALL ON FUNCTION public.coupon_claim(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coupon_claim(uuid) TO service_role;

ALTER TABLE public.coupons              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_redemptions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_accounts     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_rewards      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_transactions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.coupons, public.coupon_redemptions, public.loyalty_accounts, public.loyalty_rewards, public.loyalty_transactions FROM anon, authenticated;
GRANT ALL ON TABLE public.coupons, public.coupon_redemptions, public.loyalty_accounts, public.loyalty_rewards, public.loyalty_transactions TO service_role;
