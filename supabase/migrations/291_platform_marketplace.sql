-- 291: Platform growth — add-ons marketplace for partners (roadmap #126).
-- Additive, idempotent.
--
-- marketplace_apps      a partner's listing (manifest JSON) → admin review → approved
-- marketplace_installs  an account installed an app: granted scopes + the scoped
--                       API key created for it; the partner gets a one-time
--                       install token it exchanges for that key
-- marketplace_reviews   ratings, only from accounts that installed the app
-- marketplace_revenue   revenue-share ledger of paid apps (payouts are manual)
--
-- Partners are approved resellers (reseller_profiles.is_approved).

CREATE TABLE IF NOT EXISTS public.marketplace_apps (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  slug                text        NOT NULL,
  kind                text        NOT NULL DEFAULT 'integration' CHECK (kind IN ('integration', 'template', 'automation')),
  category            text        NOT NULL DEFAULT 'other',
  name                text        NOT NULL,
  manifest            jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- validated by lib/platform-growth/core/manifest.ts
  scopes              text[]      NOT NULL DEFAULT '{}',
  pricing_model       text        NOT NULL DEFAULT 'free' CHECK (pricing_model IN ('free', 'one_time')),
  price               numeric(12,2) NOT NULL DEFAULT 0,
  currency            text        NOT NULL DEFAULT 'USD',
  install_webhook_url text,
  webhook_secret      text,                    -- encrypted signing secret (lib/secret-box)
  status              text        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'approved', 'rejected', 'suspended')),
  review_checklist    jsonb       NOT NULL DEFAULT '{}'::jsonb,
  review_note         text,
  sandbox_result      jsonb,                   -- last admin sandbox test (status, latency, at)
  reviewed_by         uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at         timestamptz,
  submitted_at        timestamptz,
  revenue_share_pct   numeric(5,2) NOT NULL DEFAULT 20 CHECK (revenue_share_pct >= 0 AND revenue_share_pct <= 100), -- platform share
  rating_avg          numeric(3,2) NOT NULL DEFAULT 0,
  rating_count        integer     NOT NULL DEFAULT 0,
  installs_count      integer     NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS marketplace_apps_slug_key ON public.marketplace_apps (lower(slug));
CREATE INDEX IF NOT EXISTS marketplace_apps_partner_idx ON public.marketplace_apps (partner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS marketplace_apps_status_idx ON public.marketplace_apps (status, category);
CREATE INDEX IF NOT EXISTS marketplace_apps_reviewed_by_idx ON public.marketplace_apps (reviewed_by);

CREATE TABLE IF NOT EXISTS public.marketplace_installs (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id              uuid        NOT NULL REFERENCES public.marketplace_apps(id) ON DELETE CASCADE,
  user_id             uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,   -- account owner
  installed_by        uuid        REFERENCES public.users(id) ON DELETE SET NULL,           -- owner or team member
  api_key_id          uuid        REFERENCES public.api_keys(id) ON DELETE SET NULL,
  granted_scopes      text[]      NOT NULL DEFAULT '{}',
  status              text        NOT NULL DEFAULT 'active' CHECK (status IN ('pending_payment', 'active', 'uninstalled')),
  install_token_hash  text,                    -- sha256 of the one-time token sent to the partner
  install_token_expires_at timestamptz,
  pending_key_enc     text,                    -- the scoped key, encrypted, until the partner exchanges the token
  token_exchanged_at  timestamptz,
  webhook_status      integer,                 -- last HTTP status from the partner's install webhook
  payment_ref         text,                    -- Stripe checkout session (paid apps)
  installed_at        timestamptz NOT NULL DEFAULT now(),
  uninstalled_at      timestamptz
);
-- At most one live install of an app per account.
CREATE UNIQUE INDEX IF NOT EXISTS marketplace_installs_live_key ON public.marketplace_installs (app_id, user_id) WHERE status <> 'uninstalled';
CREATE UNIQUE INDEX IF NOT EXISTS marketplace_installs_token_key ON public.marketplace_installs (install_token_hash) WHERE install_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS marketplace_installs_user_idx ON public.marketplace_installs (user_id, installed_at DESC);
CREATE INDEX IF NOT EXISTS marketplace_installs_app_idx ON public.marketplace_installs (app_id, status);
CREATE INDEX IF NOT EXISTS marketplace_installs_key_idx ON public.marketplace_installs (api_key_id);
CREATE INDEX IF NOT EXISTS marketplace_installs_installed_by_idx ON public.marketplace_installs (installed_by);

CREATE TABLE IF NOT EXISTS public.marketplace_reviews (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id      uuid        NOT NULL REFERENCES public.marketplace_apps(id) ON DELETE CASCADE,
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  install_id  uuid        NOT NULL REFERENCES public.marketplace_installs(id) ON DELETE CASCADE,
  rating      smallint    NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment     text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS marketplace_reviews_app_user_key ON public.marketplace_reviews (app_id, user_id);
CREATE INDEX IF NOT EXISTS marketplace_reviews_user_idx ON public.marketplace_reviews (user_id);
CREATE INDEX IF NOT EXISTS marketplace_reviews_install_idx ON public.marketplace_reviews (install_id);

CREATE TABLE IF NOT EXISTS public.marketplace_revenue (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id          uuid        NOT NULL REFERENCES public.marketplace_apps(id) ON DELETE CASCADE,
  install_id      uuid        REFERENCES public.marketplace_installs(id) ON DELETE SET NULL,
  user_id         uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  partner_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  payment_ref     text        NOT NULL,
  gross_amount    numeric(12,2) NOT NULL,
  currency        text        NOT NULL DEFAULT 'USD',
  platform_share  numeric(12,2) NOT NULL,
  partner_share   numeric(12,2) NOT NULL,
  status          text        NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'paid', 'refunded')),
  paid_at         timestamptz,
  paid_reference  text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS marketplace_revenue_payment_key ON public.marketplace_revenue (payment_ref);
CREATE INDEX IF NOT EXISTS marketplace_revenue_partner_idx ON public.marketplace_revenue (partner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS marketplace_revenue_app_idx ON public.marketplace_revenue (app_id);
CREATE INDEX IF NOT EXISTS marketplace_revenue_user_idx ON public.marketplace_revenue (user_id);
CREATE INDEX IF NOT EXISTS marketplace_revenue_install_idx ON public.marketplace_revenue (install_id);

ALTER TABLE public.marketplace_apps     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_installs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_reviews  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_revenue  ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.marketplace_apps, public.marketplace_installs, public.marketplace_reviews, public.marketplace_revenue FROM anon, authenticated;
GRANT ALL ON TABLE public.marketplace_apps, public.marketplace_installs, public.marketplace_reviews, public.marketplace_revenue TO service_role;
