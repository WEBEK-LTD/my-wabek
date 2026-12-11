-- 290: Platform growth — affiliate program for marketers (roadmap #116).
-- Additive, idempotent. Platform-level (not per account): an affiliate is a
-- WABEK user who applied at /dashboard/affiliate and was approved by an admin.
-- Resellers keep their own program (reseller_* tables); a signup that came
-- through a reseller invite is never attributed to an affiliate.
--
-- affiliate_profiles     one per user: status, code, payout method, optional
--                        commission override
-- affiliate_clicks       one row per tracked click on /a/<code>
-- affiliate_referrals    first-touch attribution of a signup (one per referred user)
-- affiliate_commissions  one per paid platform invoice of a referred user;
--                        reversed on refund / chargeback
-- affiliate_payouts      payout requests → admin approval → paid (manual)
--
-- Program settings live in system_settings under 'affiliate_program'.

CREATE TABLE IF NOT EXISTS public.affiliate_profiles (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  code             text        NOT NULL,
  status           text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
  website          text,
  channels         text,                       -- how they plan to promote (free text)
  payout_method    text        NOT NULL DEFAULT 'bank_transfer' CHECK (payout_method IN ('bank_transfer', 'paypal', 'wise', 'other')),
  payout_details   text,                       -- encrypted (lib/secret-box), never sent back in full
  rate_override_pct numeric(5,2) CHECK (rate_override_pct IS NULL OR (rate_override_pct >= 0 AND rate_override_pct <= 90)),
  signup_ip_hash   text,                       -- the affiliate's own IP / device at application (self-referral check)
  signup_device_hash text,
  admin_note       text,
  approved_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS affiliate_profiles_user_key ON public.affiliate_profiles (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS affiliate_profiles_code_key ON public.affiliate_profiles (upper(code));
CREATE INDEX IF NOT EXISTS affiliate_profiles_status_idx ON public.affiliate_profiles (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.affiliate_clicks (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  affiliate_id  uuid        NOT NULL REFERENCES public.affiliate_profiles(id) ON DELETE CASCADE,
  visitor_id    text        NOT NULL,           -- random id kept in the attribution cookie
  ip_hash       text,
  device_hash   text,
  landing_path  text,
  referrer_host text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS affiliate_clicks_affiliate_idx ON public.affiliate_clicks (affiliate_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.affiliate_referrals (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  affiliate_id      uuid        NOT NULL REFERENCES public.affiliate_profiles(id) ON DELETE CASCADE,
  referred_user_id  uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  visitor_id        text,
  first_click_at    timestamptz,
  ip_hash           text,
  device_hash       text,
  card_fingerprints text[]      NOT NULL DEFAULT '{}',
  status            text        NOT NULL DEFAULT 'signed_up' CHECK (status IN ('signed_up', 'paid', 'flagged', 'rejected')),
  fraud_flags       text[]      NOT NULL DEFAULT '{}',
  first_paid_at     timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
-- One affiliate per referred account (first touch wins).
CREATE UNIQUE INDEX IF NOT EXISTS affiliate_referrals_user_key ON public.affiliate_referrals (referred_user_id);
CREATE INDEX IF NOT EXISTS affiliate_referrals_affiliate_idx ON public.affiliate_referrals (affiliate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS affiliate_referrals_ip_idx ON public.affiliate_referrals (affiliate_id, ip_hash);

CREATE TABLE IF NOT EXISTS public.affiliate_commissions (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  affiliate_id     uuid        NOT NULL REFERENCES public.affiliate_profiles(id) ON DELETE CASCADE,
  referral_id      uuid        NOT NULL REFERENCES public.affiliate_referrals(id) ON DELETE CASCADE,
  referred_user_id uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  payment_ref      text        NOT NULL,        -- Stripe invoice id
  charge_ref       text,                        -- Stripe charge id (refund / dispute lookups)
  period_index     integer     NOT NULL DEFAULT 1,  -- 1 = first paid invoice of this referral
  gross_amount     numeric(12,2) NOT NULL,
  currency         text        NOT NULL DEFAULT 'USD',
  rate_pct         numeric(5,2) NOT NULL,
  amount           numeric(12,2) NOT NULL,
  reversed_amount  numeric(12,2) NOT NULL DEFAULT 0,
  status           text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'flagged', 'reversed')),
  available_at     timestamptz NOT NULL,        -- end of the refund hold
  reversal_reason  text,
  reversed_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS affiliate_commissions_payment_key ON public.affiliate_commissions (affiliate_id, payment_ref);
CREATE INDEX IF NOT EXISTS affiliate_commissions_affiliate_idx ON public.affiliate_commissions (affiliate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS affiliate_commissions_referral_idx ON public.affiliate_commissions (referral_id);
CREATE INDEX IF NOT EXISTS affiliate_commissions_user_idx ON public.affiliate_commissions (referred_user_id);
CREATE INDEX IF NOT EXISTS affiliate_commissions_charge_idx ON public.affiliate_commissions (charge_ref) WHERE charge_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS affiliate_commissions_status_idx ON public.affiliate_commissions (status, available_at);

CREATE TABLE IF NOT EXISTS public.affiliate_payouts (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  affiliate_id  uuid        NOT NULL REFERENCES public.affiliate_profiles(id) ON DELETE CASCADE,
  amount        numeric(12,2) NOT NULL CHECK (amount > 0),
  currency      text        NOT NULL DEFAULT 'USD',
  method        text        NOT NULL,
  status        text        NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'paid', 'rejected')),
  reference     text,
  admin_note    text,
  decided_by    uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  requested_at  timestamptz NOT NULL DEFAULT now(),
  decided_at    timestamptz,
  paid_at       timestamptz
);
CREATE INDEX IF NOT EXISTS affiliate_payouts_affiliate_idx ON public.affiliate_payouts (affiliate_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS affiliate_payouts_status_idx ON public.affiliate_payouts (status, requested_at);
CREATE INDEX IF NOT EXISTS affiliate_payouts_decided_by_idx ON public.affiliate_payouts (decided_by);

ALTER TABLE public.affiliate_profiles    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.affiliate_clicks      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.affiliate_referrals   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.affiliate_commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.affiliate_payouts     ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.affiliate_profiles, public.affiliate_clicks, public.affiliate_referrals,
  public.affiliate_commissions, public.affiliate_payouts FROM anon, authenticated;
GRANT ALL ON TABLE public.affiliate_profiles, public.affiliate_clicks, public.affiliate_referrals,
  public.affiliate_commissions, public.affiliate_payouts TO service_role;
