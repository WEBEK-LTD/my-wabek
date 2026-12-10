-- 180: CRM growth — shared settings + quotes (roadmap #56). Additive, idempotent.
--
-- growth_settings: one row per account owner (user_id) holding the settings of
-- every growth feature as JSON (quote branding, loyalty rules, referral reward,
-- review request, cart recovery steps). Shape: lib/growth/settings.ts.
--
-- quotes: branded quotes sent to a customer as a link. deal_id / order_id are
-- references into the deals (lib/crm/deals) and orders (lib/commerce) modules
-- through adapters — deliberately NO foreign keys so this migration stands alone.
-- quote_views: one row per viewing session of the public quote page (opened at,
-- seconds on page), for "opened / how long" tracking.

CREATE TABLE IF NOT EXISTS public.growth_settings (
  user_id     uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  settings    jsonb       NOT NULL DEFAULT '{}'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.quotes (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  number             text        NOT NULL,
  title              text,
  contact_id         uuid,                       -- contacts.id (nullable, no FK: contact may be deleted)
  deal_id            uuid,                       -- deals adapter (no FK)
  order_id           text,                       -- orders adapter (no FK)
  customer_name      text,
  customer_phone     text,
  customer_email     text,
  customer_company   text,
  language           text        NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'fr', 'tr')),
  currency           text        NOT NULL DEFAULT 'USD',
  items              jsonb       NOT NULL DEFAULT '[]'::jsonb,
  discount_type      text        NOT NULL DEFAULT 'none' CHECK (discount_type IN ('none', 'percent', 'fixed')),
  discount_value     numeric(14,2) NOT NULL DEFAULT 0,
  subtotal           numeric(14,2) NOT NULL DEFAULT 0,
  discount_total     numeric(14,2) NOT NULL DEFAULT 0,
  tax_total          numeric(14,2) NOT NULL DEFAULT 0,
  total              numeric(14,2) NOT NULL DEFAULT 0,
  valid_until        date,
  terms              text,
  notes              text,
  status             text        NOT NULL DEFAULT 'draft'
                     CHECK (status IN ('draft', 'sent', 'viewed', 'accepted', 'declined', 'expired')),
  accept_action      text        NOT NULL DEFAULT 'none' CHECK (accept_action IN ('none', 'create_order', 'win_deal')),
  public_token       text        NOT NULL,
  sent_at            timestamptz,
  first_viewed_at    timestamptz,
  last_viewed_at     timestamptz,
  view_count         integer     NOT NULL DEFAULT 0,
  view_seconds       integer     NOT NULL DEFAULT 0,
  accepted_at        timestamptz,
  declined_at        timestamptz,
  decision_name      text,                       -- name typed by the customer when accepting
  decline_reason     text,
  created_by         uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS quotes_public_token_key ON public.quotes (public_token);
CREATE UNIQUE INDEX IF NOT EXISTS quotes_user_number_key ON public.quotes (user_id, number);
CREATE INDEX IF NOT EXISTS quotes_user_created_idx ON public.quotes (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS quotes_user_status_idx ON public.quotes (user_id, status);
CREATE INDEX IF NOT EXISTS quotes_contact_idx ON public.quotes (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS quotes_deal_idx ON public.quotes (deal_id) WHERE deal_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.quote_views (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id     uuid        NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  started_at   timestamptz NOT NULL DEFAULT now(),
  last_ping_at timestamptz NOT NULL DEFAULT now(),
  seconds      integer     NOT NULL DEFAULT 0,
  device       text,
  ip_hash      text
);
CREATE INDEX IF NOT EXISTS quote_views_quote_idx ON public.quote_views (quote_id, started_at DESC);
CREATE INDEX IF NOT EXISTS quote_views_user_idx ON public.quote_views (user_id);

-- Same lockdown as 026/030/035/036/039: server-only tables (the app uses the
-- service-role key; anon / authenticated get nothing through PostgREST).
ALTER TABLE public.growth_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quotes          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quote_views     ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.growth_settings, public.quotes, public.quote_views FROM anon, authenticated;
GRANT ALL ON TABLE public.growth_settings, public.quotes, public.quote_views TO service_role;
