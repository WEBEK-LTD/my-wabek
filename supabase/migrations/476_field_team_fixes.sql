-- 476: Field team. Additive.
--
-- field_visits.completed_at          when a visit became done, also without a check-out by the rep
-- geo_locations.retry_at             a look-up that must wait (limit reached, look-ups off) steps aside
-- geocode_queue()                    pending look-ups, one account at a time in turn
-- field_contact_addresses()          contacts with an address field and no point on the map yet
-- field_order_addresses()            the newest order address of contacts with no point yet
-- warranty_registration_pages.old_slugs   earlier links of a page: labels printed with them keep working

ALTER TABLE public.field_visits ADD COLUMN IF NOT EXISTS completed_at timestamptz;

CREATE OR REPLACE FUNCTION public.field_visit_completed() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.completed_at := CASE WHEN NEW.status = 'done' THEN COALESCE(NEW.checkout_at, NEW.completed_at, now()) END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.field_visit_completed() FROM PUBLIC, anon, authenticated;

UPDATE public.field_visits SET completed_at = COALESCE(checkout_at, updated_at) WHERE status = 'done' AND completed_at IS NULL;

DROP TRIGGER IF EXISTS trg_field_visit_completed ON public.field_visits;
CREATE TRIGGER trg_field_visit_completed BEFORE INSERT OR UPDATE ON public.field_visits
  FOR EACH ROW EXECUTE FUNCTION public.field_visit_completed();

CREATE INDEX IF NOT EXISTS idx_field_visits_completed ON public.field_visits (user_id, completed_at) WHERE completed_at IS NOT NULL;

ALTER TABLE public.geo_locations ADD COLUMN IF NOT EXISTS retry_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_geo_locations_queue ON public.geo_locations (user_id, updated_at) WHERE status = 'pending';

CREATE OR REPLACE FUNCTION public.geocode_queue(p_limit integer)
RETURNS TABLE (id uuid, user_id uuid, address text, attempts integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT q.id, q.user_id, q.address, q.attempts FROM (
    SELECT g.id, g.user_id, g.address, g.attempts::integer AS attempts, g.updated_at,
           row_number() OVER (PARTITION BY g.user_id ORDER BY g.updated_at, g.id) AS turn
    FROM public.geo_locations g
    WHERE g.status = 'pending' AND g.attempts < 4 AND (g.retry_at IS NULL OR g.retry_at <= now())
  ) q ORDER BY q.turn, q.updated_at, q.id LIMIT GREATEST(1, LEAST(p_limit, 500));
$$;
REVOKE ALL ON FUNCTION public.geocode_queue(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.geocode_queue(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.field_contact_addresses(p_user uuid, p_keys text[], p_after uuid, p_limit integer)
RETURNS TABLE (contact_id uuid, fields jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, c.variables FROM public.contacts c
  WHERE c.user_id = p_user AND (p_after IS NULL OR c.id > p_after)
    AND jsonb_typeof(c.variables) = 'object' AND c.variables ?| p_keys
    AND NOT EXISTS (SELECT 1 FROM public.geo_locations g WHERE g.contact_id = c.id)
  ORDER BY c.id LIMIT GREATEST(1, LEAST(p_limit, 1000));
$$;
REVOKE ALL ON FUNCTION public.field_contact_addresses(uuid, text[], uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.field_contact_addresses(uuid, text[], uuid, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.field_order_addresses(p_user uuid, p_after uuid, p_limit integer)
RETURNS TABLE (contact_id uuid, address jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT ON (o.contact_id) o.contact_id, to_jsonb(o.address) FROM public.commerce_orders o
  WHERE o.user_id = p_user AND o.contact_id IS NOT NULL AND o.address IS NOT NULL AND (p_after IS NULL OR o.contact_id > p_after)
    AND NOT EXISTS (SELECT 1 FROM public.geo_locations g WHERE g.contact_id = o.contact_id)
  ORDER BY o.contact_id, o.created_at DESC LIMIT GREATEST(1, LEAST(p_limit, 1000));
$$;
REVOKE ALL ON FUNCTION public.field_order_addresses(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.field_order_addresses(uuid, uuid, integer) TO service_role;

ALTER TABLE public.warranty_registration_pages ADD COLUMN IF NOT EXISTS old_slugs text[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_warranty_pages_old_slugs ON public.warranty_registration_pages USING gin (old_slugs);

NOTIFY pgrst, 'reload schema';
