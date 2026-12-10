-- 182: CRM growth — referral program "bring a friend" (roadmap #70).
-- Additive, idempotent.
--
-- referral_codes  one personal code per customer (phone) of the account
-- referrals       a friend who came through a code: pending → signed_up →
--                 converted (first purchase) → rewarded

CREATE TABLE IF NOT EXISTS public.referral_codes (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  code           text        NOT NULL,
  phone          text        NOT NULL,
  name           text,
  contact_id     uuid,                             -- contacts.id when known (no FK)
  clicks         integer     NOT NULL DEFAULT 0,
  signups        integer     NOT NULL DEFAULT 0,
  conversions    integer     NOT NULL DEFAULT 0,
  points_earned  integer     NOT NULL DEFAULT 0,
  revenue        numeric(14,2) NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now()
);
-- Codes are unique across accounts: the public link is /ref/<code>.
CREATE UNIQUE INDEX IF NOT EXISTS referral_codes_code_key ON public.referral_codes (upper(code));
CREATE UNIQUE INDEX IF NOT EXISTS referral_codes_user_phone_key ON public.referral_codes (user_id, phone);
CREATE INDEX IF NOT EXISTS referral_codes_leaderboard_idx ON public.referral_codes (user_id, conversions DESC, signups DESC);

CREATE TABLE IF NOT EXISTS public.referrals (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  code_id            uuid        NOT NULL REFERENCES public.referral_codes(id) ON DELETE CASCADE,
  friend_phone       text        NOT NULL,
  friend_name        text,
  friend_contact_id  uuid,
  status             text        NOT NULL DEFAULT 'signed_up' CHECK (status IN ('signed_up', 'converted', 'rewarded', 'rejected')),
  order_ref          text,
  order_amount       numeric(14,2),
  referrer_points    integer     NOT NULL DEFAULT 0,
  friend_points      integer     NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now(),
  converted_at       timestamptz,
  rewarded_at        timestamptz
);
-- A friend can be referred once per account.
CREATE UNIQUE INDEX IF NOT EXISTS referrals_user_friend_key ON public.referrals (user_id, friend_phone);
CREATE INDEX IF NOT EXISTS referrals_code_idx ON public.referrals (code_id, created_at DESC);
CREATE INDEX IF NOT EXISTS referrals_user_created_idx ON public.referrals (user_id, created_at DESC);

ALTER TABLE public.referral_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referrals      ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.referral_codes, public.referrals FROM anon, authenticated;
GRANT ALL ON TABLE public.referral_codes, public.referrals TO service_role;
