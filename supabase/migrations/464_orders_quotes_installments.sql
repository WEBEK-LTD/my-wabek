-- 464: Orders and quotes agree on what a customer pays.
-- Idempotent. Needs 140, 141, 180.
--
-- * quotes: amounts in 3 decimals like orders (TND, KWD, BHD, OMR, JOD), and
--   accept_error = why accepting did not create the order / win the deal.
-- * commerce_orders.quiet: a store sent the order without asking for messages,
--   so automations (journeys) must not write to the customer about it.
-- * Installments left "due" on orders that owe nothing: paying an order in full
--   or closing it did not close them, so the customer kept getting reminders.
-- * Closed orders whose large discount was never decided: nothing is left to
--   decide, so they no longer wait for a manager.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'quotes'
              AND column_name IN ('discount_value', 'subtotal', 'discount_total', 'tax_total', 'total') AND numeric_scale < 3) THEN
    ALTER TABLE public.quotes
      ALTER COLUMN discount_value TYPE numeric(15,3),
      ALTER COLUMN subtotal       TYPE numeric(15,3),
      ALTER COLUMN discount_total TYPE numeric(15,3),
      ALTER COLUMN tax_total      TYPE numeric(15,3),
      ALTER COLUMN total          TYPE numeric(15,3);
  END IF;
END $$;

ALTER TABLE public.quotes          ADD COLUMN IF NOT EXISTS accept_error text;
ALTER TABLE public.commerce_orders ADD COLUMN IF NOT EXISTS quiet boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.quotes.accept_error    IS 'Why accepting the quote did not create its order or win its deal (code); null = it did.';
COMMENT ON COLUMN public.commerce_orders.quiet  IS 'Sent by a store through the API without "notify": automations do not message the customer about it.';

UPDATE public.commerce_installments i
   SET status  = CASE WHEN o.payment_status = 'paid' AND o.status NOT IN ('cancelled', 'returned') THEN 'paid' ELSE 'cancelled' END,
       paid_at = CASE WHEN o.payment_status = 'paid' AND o.status NOT IN ('cancelled', 'returned') THEN COALESCE(o.paid_at, o.updated_at) END,
       updated_at = now()
  FROM public.commerce_orders o
 WHERE o.id = i.order_id AND i.status = 'due'
   AND (o.payment_status IN ('paid', 'refunded') OR o.status IN ('cancelled', 'returned'));

UPDATE public.commerce_orders SET approval_status = 'not_required', updated_at = now()
 WHERE approval_status = 'pending' AND status IN ('cancelled', 'returned');

NOTIFY pgrst, 'reload schema';
