-- 185: CRM growth — abandoned-cart reminders for WooCommerce and Wix
-- (roadmap #34). Additive, idempotent.
--
-- A cart arrives from the Wix "abandoned checkout" webhook or from the WABEK
-- WordPress plugin (POST /api/v1/growth/carts). The runner sends up to 3 timed
-- reminders (settings: growth_settings.settings.cart) and stops when an order
-- is placed (Wix order webhook, plugin, POST /api/v1/growth/purchases) — the cart is then
-- "recovered" when it had been reminded at least once (recovered_amount feeds
-- the recovered-revenue report).

CREATE TABLE IF NOT EXISTS public.abandoned_carts (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  source             text        NOT NULL CHECK (source IN ('woocommerce', 'wix', 'api')),
  external_id        text        NOT NULL,
  phone              text,
  name               text,
  email              text,
  language           text,
  currency           text,
  total              numeric(14,2) NOT NULL DEFAULT 0,
  items              jsonb       NOT NULL DEFAULT '[]'::jsonb,
  cart_url           text,
  status             text        NOT NULL DEFAULT 'open'
                     CHECK (status IN ('open', 'recovered', 'converted', 'expired', 'opted_out', 'failed')),
  reminders_sent     integer     NOT NULL DEFAULT 0,
  last_reminder_at   timestamptz,
  next_reminder_at   timestamptz,
  abandoned_at       timestamptz NOT NULL DEFAULT now(),
  recovered_order_ref text,
  recovered_amount   numeric(14,2),
  recovered_at       timestamptz,
  last_error         text,
  locked_until       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS abandoned_carts_source_key ON public.abandoned_carts (user_id, source, external_id);
CREATE INDEX IF NOT EXISTS abandoned_carts_due_idx ON public.abandoned_carts (next_reminder_at) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS abandoned_carts_user_created_idx ON public.abandoned_carts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS abandoned_carts_user_phone_idx ON public.abandoned_carts (user_id, phone) WHERE status = 'open';

ALTER TABLE public.abandoned_carts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.abandoned_carts FROM anon, authenticated;
GRANT ALL ON TABLE public.abandoned_carts TO service_role;
