-- 452: Customer insights for accounts with more than 1000 customers.
--
-- lib/insights/compute.ts read insights_customer_stats, insights_message_stats
-- and insights_support_stats as rows. PostgREST returns at most 1000 rows per
-- call, so the other customers were taken for customers without orders and lost
-- their RFM segment and churn risk. One jsonb value has no such limit, and the
-- numbers are computed once instead of once per page of 1000.
--
-- Nothing is repaired here: the next run (nightly, or "Refresh now") fills in
-- the missing customers. Additive and idempotent.

-- { customers, messages, support }: the rows of the three functions, messages
-- and support only for customers with orders (nobody else gets a score).
CREATE OR REPLACE FUNCTION public.insights_contact_stats(p_user uuid)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = public
AS $$
  WITH c AS MATERIALIZED (SELECT * FROM public.insights_customer_stats(p_user))
  SELECT jsonb_build_object(
    'customers', (SELECT COALESCE(jsonb_agg(c), '[]'::jsonb) FROM c),
    'messages',  (SELECT COALESCE(jsonb_agg(m), '[]'::jsonb) FROM public.insights_message_stats(p_user) m WHERE m.contact_id IN (SELECT c.contact_id FROM c)),
    'support',   (SELECT COALESCE(jsonb_agg(s), '[]'::jsonb) FROM public.insights_support_stats(p_user) s WHERE s.contact_id IN (SELECT c.contact_id FROM c)))
$$;

REVOKE ALL ON FUNCTION public.insights_contact_stats(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.insights_contact_stats(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
