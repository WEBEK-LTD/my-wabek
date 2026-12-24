-- Orders ready for a courier are listed oldest first, in pages with a total, so
-- the database has to leave out those that already have a delivery. PostgREST
-- offers a function on a row as a column to filter by.
--
--  1. open_delivery(order): a courier has this order, or it was delivered.
--  2. ready_for_delivery(order): no open delivery, and it is confirmed or paid,
--     or it was sent and its delivery failed or was cancelled.
--
-- Additive and idempotent.

CREATE OR REPLACE FUNCTION public.open_delivery(o public.commerce_orders)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM delivery_jobs j WHERE j.commerce_order_id = o.id
    AND j.status IN ('unassigned', 'assigned', 'picked_up', 'on_the_way', 'delivered'))
$$;

CREATE OR REPLACE FUNCTION public.open_delivery(o public.crm_orders)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM delivery_jobs j WHERE j.cod_order_id = o.id
    AND j.status IN ('unassigned', 'assigned', 'picked_up', 'on_the_way', 'delivered'))
$$;

CREATE OR REPLACE FUNCTION public.ready_for_delivery(o public.commerce_orders)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN o.status IN ('confirmed', 'paid') THEN NOT public.open_delivery(o)
    WHEN o.status = 'shipped' THEN NOT public.open_delivery(o)
      AND EXISTS (SELECT 1 FROM delivery_jobs j WHERE j.commerce_order_id = o.id AND j.status IN ('failed', 'cancelled'))
    ELSE false END
$$;

REVOKE ALL ON FUNCTION public.open_delivery(public.commerce_orders), public.open_delivery(public.crm_orders), public.ready_for_delivery(public.commerce_orders) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.open_delivery(public.commerce_orders), public.open_delivery(public.crm_orders), public.ready_for_delivery(public.commerce_orders) TO service_role;

NOTIFY pgrst, 'reload schema';
