-- 140: Commerce core — catalog, orders, payments, delivery zones, settings
-- (roadmap #55 #57 #58 #60 #61 #67 #83). Additive and idempotent: safe to re-run.
--
-- Every row belongs to the account owner (user_id = owner id); team members act
-- through the API with the `commerce` permission section. All tables are
-- server-only like the rest of the schema (026/030): RLS on, nothing granted to
-- anon / authenticated — the app uses the service-role key.
--
-- Store connectors (Salla, Zid, Shopify, Trendyol, Ikas, WooCommerce, Wix …)
-- upsert into commerce_products / commerce_orders on (user_id, external_source,
-- external_id) through lib/commerce/catalog.ts and lib/commerce/orders.ts.

-- ── Settings (one row per account) ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.commerce_settings (
  user_id                 uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  store_name              text,
  base_currency           text        NOT NULL DEFAULT 'USD',
  vat_rate                numeric(6,3) NOT NULL DEFAULT 0,
  prices_include_vat      boolean     NOT NULL DEFAULT true,
  vat_number              text,
  default_language        text        NOT NULL DEFAULT 'ar',
  store_lat               double precision,
  store_lng               double precision,
  store_address           text,
  low_stock_threshold     integer     NOT NULL DEFAULT 5,
  -- {"EGP": 48.5, "SAR": 3.75}: units of the currency per 1 base currency (manual or fetched)
  fx_rates                jsonb       NOT NULL DEFAULT '{}'::jsonb,
  fx_updated_at           timestamptz,
  -- Per status: {"confirmed": {"enabled": true, "meta_template": "order_confirmed", "text": {"en": "...", "ar": "..."}}}
  status_notifications    jsonb       NOT NULL DEFAULT '{}'::jsonb,
  -- Manual-transfer instructions: {"instapay": {"enabled": true, "handle": "..."}, "vodafone_cash": {...}, "bank": {...}, "cash_on_delivery": {...}}
  manual_methods          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  -- Discounts above this percentage need a manager's approval (0 = off). Business plans (allow_price_lists).
  discount_approval_pct   numeric(5,2) NOT NULL DEFAULT 0,
  installment_reminder_days integer   NOT NULL DEFAULT 2,
  overdue_reminder_every_days integer NOT NULL DEFAULT 3,
  meta_catalog_id         text,
  -- WooCommerce REST credentials (consumer secret encrypted by lib/secret-box.ts)
  woo_store_url           text,
  woo_consumer_key        text,
  woo_consumer_secret     text,
  last_sync               jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

-- ── Products ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.commerce_products (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  external_source     text        NOT NULL DEFAULT 'manual',
  external_id         text        NOT NULL DEFAULT gen_random_uuid()::text,
  sku                 text,
  name                text        NOT NULL,
  description         text,
  category            text,
  image_url           text,
  product_url         text,
  price               numeric(14,3) NOT NULL DEFAULT 0,
  compare_at_price    numeric(14,3),
  currency            text        NOT NULL DEFAULT 'USD',
  vat_rate            numeric(6,3),
  track_inventory     boolean     NOT NULL DEFAULT false,
  stock_qty           integer     NOT NULL DEFAULT 0,
  low_stock_threshold integer,
  low_stock_alerted_at timestamptz,
  is_active           boolean     NOT NULL DEFAULT true,
  -- product_retailer_id in the account's Meta (Cloud API) catalog
  meta_retailer_id    text,
  attributes          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  synced_at           timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS commerce_products_external_key
  ON public.commerce_products (user_id, external_source, external_id);
CREATE INDEX IF NOT EXISTS commerce_products_user_idx ON public.commerce_products (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS commerce_products_user_sku_idx ON public.commerce_products (user_id, sku) WHERE sku IS NOT NULL;
CREATE INDEX IF NOT EXISTS commerce_products_retailer_idx ON public.commerce_products (user_id, meta_retailer_id) WHERE meta_retailer_id IS NOT NULL;

-- ── Delivery zones ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.commerce_delivery_zones (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name          text        NOT NULL,
  kind          text        NOT NULL DEFAULT 'radius' CHECK (kind IN ('radius', 'polygon', 'city')),
  radius_km     numeric(8,2),
  center_lat    double precision,
  center_lng    double precision,
  polygon       jsonb,                       -- [[lat, lng], ...]
  cities        text[]      NOT NULL DEFAULT '{}',
  fee           numeric(14,3) NOT NULL DEFAULT 0,
  free_over     numeric(14,3),
  min_order     numeric(14,3),
  currency      text        NOT NULL DEFAULT 'USD',
  sort_order    integer     NOT NULL DEFAULT 0,
  is_active     boolean     NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS commerce_delivery_zones_user_idx ON public.commerce_delivery_zones (user_id, sort_order);

-- ── Orders ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.commerce_orders (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  number             integer     NOT NULL,
  contact_id         uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  instance_id        uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  customer_name      text,
  customer_phone     text,
  language           text        NOT NULL DEFAULT 'ar',
  status             text        NOT NULL DEFAULT 'new'
                     CHECK (status IN ('new', 'confirmed', 'paid', 'shipped', 'delivered', 'cancelled', 'returned')),
  payment_status     text        NOT NULL DEFAULT 'unpaid'
                     CHECK (payment_status IN ('unpaid', 'pending', 'partially_paid', 'paid', 'refunded', 'failed')),
  payment_method     text,
  -- Short code the customer puts in a manual transfer (InstaPay / Vodafone Cash …)
  payment_reference  text,
  currency           text        NOT NULL DEFAULT 'USD',
  base_currency      text        NOT NULL DEFAULT 'USD',
  -- Units of `currency` per 1 `base_currency` when the order was placed
  exchange_rate      numeric(18,8) NOT NULL DEFAULT 1,
  subtotal           numeric(14,3) NOT NULL DEFAULT 0,
  discount_pct       numeric(5,2)  NOT NULL DEFAULT 0,
  discount_total     numeric(14,3) NOT NULL DEFAULT 0,
  vat_rate           numeric(6,3)  NOT NULL DEFAULT 0,
  prices_include_vat boolean       NOT NULL DEFAULT true,
  vat_total          numeric(14,3) NOT NULL DEFAULT 0,
  delivery_fee       numeric(14,3) NOT NULL DEFAULT 0,
  total              numeric(14,3) NOT NULL DEFAULT 0,
  amount_paid        numeric(14,3) NOT NULL DEFAULT 0,
  address            jsonb,                  -- {text, city, lat, lng, name}
  delivery_zone_id   uuid        REFERENCES public.commerce_delivery_zones(id) ON DELETE SET NULL,
  awaiting           text,                   -- what the chat flow waits for: 'address' | null
  notes              text,
  source             text        NOT NULL DEFAULT 'manual',
  external_source    text,
  external_id        text,
  price_list_id      uuid,
  approval_status    text        NOT NULL DEFAULT 'not_required'
                     CHECK (approval_status IN ('not_required', 'pending', 'approved', 'rejected')),
  approved_by        uuid,
  approved_at        timestamptz,
  subscription_id    uuid,
  created_by         uuid,
  confirmed_at       timestamptz,
  paid_at            timestamptz,
  shipped_at         timestamptz,
  delivered_at       timestamptz,
  cancelled_at       timestamptz,
  returned_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS commerce_orders_number_key ON public.commerce_orders (user_id, number);
CREATE UNIQUE INDEX IF NOT EXISTS commerce_orders_external_key
  ON public.commerce_orders (user_id, external_source, external_id) WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS commerce_orders_payment_ref_key
  ON public.commerce_orders (user_id, payment_reference) WHERE payment_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS commerce_orders_user_created_idx ON public.commerce_orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS commerce_orders_user_status_idx ON public.commerce_orders (user_id, status);
CREATE INDEX IF NOT EXISTS commerce_orders_contact_idx ON public.commerce_orders (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS commerce_orders_phone_idx ON public.commerce_orders (user_id, customer_phone);
CREATE INDEX IF NOT EXISTS commerce_orders_instance_idx ON public.commerce_orders (instance_id) WHERE instance_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS commerce_orders_zone_idx ON public.commerce_orders (delivery_zone_id) WHERE delivery_zone_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.commerce_order_items (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    uuid        NOT NULL REFERENCES public.commerce_orders(id) ON DELETE CASCADE,
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  product_id  uuid        REFERENCES public.commerce_products(id) ON DELETE SET NULL,
  name        text        NOT NULL,
  sku         text,
  image_url   text,
  unit_price  numeric(14,3) NOT NULL DEFAULT 0,
  quantity    integer     NOT NULL DEFAULT 1 CHECK (quantity > 0),
  line_total  numeric(14,3) NOT NULL DEFAULT 0,
  vat_rate    numeric(6,3),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS commerce_order_items_order_idx ON public.commerce_order_items (order_id);
CREATE INDEX IF NOT EXISTS commerce_order_items_user_idx ON public.commerce_order_items (user_id);
CREATE INDEX IF NOT EXISTS commerce_order_items_product_idx ON public.commerce_order_items (product_id) WHERE product_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.commerce_order_events (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    uuid        NOT NULL REFERENCES public.commerce_orders(id) ON DELETE CASCADE,
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  type        text        NOT NULL,          -- created | status | payment | notification | approval | note | address
  from_value  text,
  to_value    text,
  actor_id    uuid,
  details     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS commerce_order_events_order_idx ON public.commerce_order_events (order_id, created_at);
CREATE INDEX IF NOT EXISTS commerce_order_events_user_idx ON public.commerce_order_events (user_id);

-- ── Payment provider accounts (the account's OWN keys) ───────────────────────
CREATE TABLE IF NOT EXISTS public.commerce_payment_accounts (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  provider       text        NOT NULL,     -- stripe | paymob | iyzico | fawry | moyasar | tabby | tamara
  is_active      boolean     NOT NULL DEFAULT true,
  test_mode      boolean     NOT NULL DEFAULT false,
  -- Secret fields, AES-256-GCM (lib/secret-box.ts, AAD commerce_payment_accounts:<user>:<provider>)
  secrets        text,
  -- Non-secret configuration (integration ids, merchant code, public keys …)
  config         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  -- Random public id in the webhook URL /api/commerce/webhooks/<provider>/<token>
  webhook_token  text        NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', ''),
  verified_at    timestamptz,
  last_event_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS commerce_payment_accounts_user_provider_key ON public.commerce_payment_accounts (user_id, provider);
CREATE UNIQUE INDEX IF NOT EXISTS commerce_payment_accounts_webhook_token_key ON public.commerce_payment_accounts (webhook_token);

CREATE TABLE IF NOT EXISTS public.commerce_payments (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  order_id        uuid        NOT NULL REFERENCES public.commerce_orders(id) ON DELETE CASCADE,
  installment_id  uuid,
  provider        text        NOT NULL,     -- stripe | paymob | … | manual
  method          text,                     -- card | fawry | instapay | vodafone_cash | mada | stc_pay | tabby | tamara | cash | bank
  amount          numeric(14,3) NOT NULL,
  currency        text        NOT NULL,
  status          text        NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'paid', 'failed', 'expired', 'cancelled', 'refunded')),
  provider_ref    text,                     -- checkout session / order / invoice id at the provider
  url             text,                     -- payment link sent to the customer
  reference_code  text,                     -- e.g. Fawry reference number
  expires_at      timestamptz,
  paid_at         timestamptz,
  raw             jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS commerce_payments_provider_ref_key
  ON public.commerce_payments (user_id, provider, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS commerce_payments_order_idx ON public.commerce_payments (order_id);
CREATE INDEX IF NOT EXISTS commerce_payments_user_idx ON public.commerce_payments (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS commerce_payments_installment_idx ON public.commerce_payments (installment_id) WHERE installment_id IS NOT NULL;

-- Webhook idempotency: one row per processed provider event.
CREATE TABLE IF NOT EXISTS public.commerce_payment_events (
  id          text        PRIMARY KEY,      -- '<provider>:<user>:<event id>'
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS commerce_payment_events_user_idx ON public.commerce_payment_events (user_id);

-- ── Lockdown (same as 026/030/045) ───────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'commerce_settings', 'commerce_products', 'commerce_delivery_zones', 'commerce_orders',
    'commerce_order_items', 'commerce_order_events', 'commerce_payment_accounts',
    'commerce_payments', 'commerce_payment_events'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
