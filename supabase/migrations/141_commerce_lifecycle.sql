-- 141: Commerce lifecycle — installments (#68), recurring orders (#81),
-- back-in-stock / price-drop alerts (#82), price lists + discount approval (#59).
-- Additive and idempotent. Needs 140.

-- ── Installment plans (#68) ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.commerce_installments (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  order_id          uuid        NOT NULL REFERENCES public.commerce_orders(id) ON DELETE CASCADE,
  seq               integer     NOT NULL,
  amount            numeric(14,3) NOT NULL,
  currency          text        NOT NULL,
  due_date          date        NOT NULL,
  status            text        NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'paid', 'cancelled')),
  paid_at           timestamptz,
  payment_id        uuid        REFERENCES public.commerce_payments(id) ON DELETE SET NULL,
  last_reminder_at  timestamptz,
  reminder_count    integer     NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS commerce_installments_order_seq_key ON public.commerce_installments (order_id, seq);
CREATE INDEX IF NOT EXISTS commerce_installments_user_idx ON public.commerce_installments (user_id, due_date);
CREATE INDEX IF NOT EXISTS commerce_installments_due_idx ON public.commerce_installments (due_date) WHERE status = 'due';
CREATE INDEX IF NOT EXISTS commerce_installments_payment_idx ON public.commerce_installments (payment_id) WHERE payment_id IS NOT NULL;

-- ── Recurring orders / subscriptions (#81) ───────────────────────────────────
CREATE TABLE IF NOT EXISTS public.commerce_subscriptions (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id          uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  customer_name       text,
  customer_phone      text        NOT NULL,
  language            text        NOT NULL DEFAULT 'ar',
  items               jsonb       NOT NULL DEFAULT '[]'::jsonb,   -- [{product_id, quantity}]
  interval_unit       text        NOT NULL DEFAULT 'month' CHECK (interval_unit IN ('day', 'week', 'month')),
  interval_count      integer     NOT NULL DEFAULT 1 CHECK (interval_count BETWEEN 1 AND 365),
  next_run_on         date        NOT NULL,
  remind_days_before  integer     NOT NULL DEFAULT 1 CHECK (remind_days_before BETWEEN 0 AND 30),
  auto_create_order   boolean     NOT NULL DEFAULT true,
  address             jsonb,
  notes               text,
  status              text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'cancelled')),
  last_reminded_for   date,
  last_order_id       uuid        REFERENCES public.commerce_orders(id) ON DELETE SET NULL,
  cycles_done         integer     NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS commerce_subscriptions_user_idx ON public.commerce_subscriptions (user_id, next_run_on);
CREATE INDEX IF NOT EXISTS commerce_subscriptions_due_idx ON public.commerce_subscriptions (next_run_on) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS commerce_subscriptions_contact_idx ON public.commerce_subscriptions (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS commerce_subscriptions_last_order_idx ON public.commerce_subscriptions (last_order_id) WHERE last_order_id IS NOT NULL;

-- ── Back-in-stock / price-drop alerts (#82) ──────────────────────────────────
CREATE TABLE IF NOT EXISTS public.commerce_stock_alerts (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  product_id     uuid        NOT NULL REFERENCES public.commerce_products(id) ON DELETE CASCADE,
  contact_id     uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  phone          text        NOT NULL,
  kind           text        NOT NULL CHECK (kind IN ('back_in_stock', 'price_drop')),
  price_at_signup numeric(14,3),
  language       text        NOT NULL DEFAULT 'ar',
  status         text        NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'notified', 'cancelled')),
  notified_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS commerce_stock_alerts_waiting_key
  ON public.commerce_stock_alerts (user_id, product_id, phone, kind) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS commerce_stock_alerts_user_idx ON public.commerce_stock_alerts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS commerce_stock_alerts_product_idx ON public.commerce_stock_alerts (product_id, status);
CREATE INDEX IF NOT EXISTS commerce_stock_alerts_contact_idx ON public.commerce_stock_alerts (contact_id) WHERE contact_id IS NOT NULL;

-- ── Price lists by customer type (#59) ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.commerce_price_lists (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name          text        NOT NULL,
  customer_type text        NOT NULL DEFAULT 'retail',   -- wholesale | retail | vip | custom label
  discount_pct  numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 100),
  min_quantity  integer     NOT NULL DEFAULT 1,
  is_active     boolean     NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS commerce_price_lists_user_idx ON public.commerce_price_lists (user_id);

-- Fixed prices that override the list's percentage for given products.
CREATE TABLE IF NOT EXISTS public.commerce_price_list_items (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  price_list_id  uuid        NOT NULL REFERENCES public.commerce_price_lists(id) ON DELETE CASCADE,
  product_id     uuid        NOT NULL REFERENCES public.commerce_products(id) ON DELETE CASCADE,
  price          numeric(14,3) NOT NULL CHECK (price >= 0),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS commerce_price_list_items_key ON public.commerce_price_list_items (price_list_id, product_id);
CREATE INDEX IF NOT EXISTS commerce_price_list_items_user_idx ON public.commerce_price_list_items (user_id);
CREATE INDEX IF NOT EXISTS commerce_price_list_items_product_idx ON public.commerce_price_list_items (product_id);

-- Which price list a customer (contact) buys with.
CREATE TABLE IF NOT EXISTS public.commerce_customer_price_lists (
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id     uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  price_list_id  uuid        NOT NULL REFERENCES public.commerce_price_lists(id) ON DELETE CASCADE,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, contact_id)
);
CREATE INDEX IF NOT EXISTS commerce_customer_price_lists_contact_idx ON public.commerce_customer_price_lists (contact_id);
CREATE INDEX IF NOT EXISTS commerce_customer_price_lists_list_idx ON public.commerce_customer_price_lists (price_list_id);

-- Late foreign keys on 140's orders (guarded: ADD CONSTRAINT has no IF NOT EXISTS).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'commerce_orders_price_list_fk') THEN
    ALTER TABLE public.commerce_orders ADD CONSTRAINT commerce_orders_price_list_fk
      FOREIGN KEY (price_list_id) REFERENCES public.commerce_price_lists(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'commerce_orders_subscription_fk') THEN
    ALTER TABLE public.commerce_orders ADD CONSTRAINT commerce_orders_subscription_fk
      FOREIGN KEY (subscription_id) REFERENCES public.commerce_subscriptions(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'commerce_payments_installment_fk') THEN
    ALTER TABLE public.commerce_payments ADD CONSTRAINT commerce_payments_installment_fk
      FOREIGN KEY (installment_id) REFERENCES public.commerce_installments(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS commerce_orders_price_list_idx ON public.commerce_orders (price_list_id) WHERE price_list_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS commerce_orders_subscription_idx ON public.commerce_orders (subscription_id) WHERE subscription_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'commerce_installments', 'commerce_subscriptions', 'commerce_stock_alerts',
    'commerce_price_lists', 'commerce_price_list_items', 'commerce_customer_price_lists'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
