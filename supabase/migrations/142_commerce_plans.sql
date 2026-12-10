-- 142: Plan gating for commerce. Additive and idempotent.
--
--   allow_commerce     catalog, orders, payment links, local payment methods,
--                      delivery zones, VAT / multi-currency, installments,
--                      recurring orders, stock alerts, inventory      (Pro+)
--   allow_price_lists  price lists by customer type + discount approval (Business)
--   max_products       catalog size (-1 = unlimited)
--   max_orders_month   orders created per calendar month (-1 = unlimited)
--
-- Defaults are closed (false / 0) so a custom plan never gets commerce by
-- accident; the four standard plans are set by name below. A lower tier never
-- gets more than a higher one.
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_commerce    boolean DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_price_lists boolean DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_products      integer DEFAULT 0;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_orders_month  integer DEFAULT 0;

-- Only plans still on the column defaults are touched, so re-running never
-- overwrites what an admin changed later in /admin/plans. Free and Starter
-- keep the closed defaults.
UPDATE public.plans SET allow_commerce = true, allow_price_lists = false, max_products = 1000, max_orders_month = 2000
  WHERE name ILIKE 'pro'
    AND COALESCE(allow_commerce, false) = false AND COALESCE(max_products, 0) = 0 AND COALESCE(max_orders_month, 0) = 0;
UPDATE public.plans SET allow_commerce = true, allow_price_lists = true, max_products = -1, max_orders_month = -1
  WHERE name ILIKE 'business'
    AND COALESCE(allow_commerce, false) = false AND COALESCE(max_products, 0) = 0 AND COALESCE(max_orders_month, 0) = 0;
