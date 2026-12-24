-- Customer map, visits and team challenges.
--
-- Map
--   * A pin that is right stays until the new address has been found: the new
--     address waits in geo_locations.look_up instead of emptying the row.
--   * Finding addresses moves from the page to the every-minute job
--     (field_settings.discover_at / discover_from). It also sees addresses that
--     changed since they were last compared (geo_locations.checked_at).
--   * field_map_visits(): the last and the open visit of every customer, so
--     that an account with many visits does not lose any.
-- Challenges
--   * start_notified_at: the start is announced once, when the challenge starts.
--   * job_tried_at: a challenge that cannot be computed goes behind the others.
--   * field_reply_times(): reply speed counted in the database, only replies
--     inside the period.
-- Additive and idempotent.

ALTER TABLE public.geo_locations ADD COLUMN IF NOT EXISTS look_up text;
ALTER TABLE public.geo_locations ADD COLUMN IF NOT EXISTS look_up_source text;
ALTER TABLE public.geo_locations ADD COLUMN IF NOT EXISTS checked_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_geo_locations_look_up ON public.geo_locations (user_id, updated_at) WHERE look_up IS NOT NULL;

ALTER TABLE public.field_settings ADD COLUMN IF NOT EXISTS map_opened_at timestamptz;
ALTER TABLE public.field_settings ADD COLUMN IF NOT EXISTS discover_at timestamptz;
ALTER TABLE public.field_settings ADD COLUMN IF NOT EXISTS discover_from text;
ALTER TABLE public.field_settings ADD COLUMN IF NOT EXISTS discover_all boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_field_settings_discover ON public.field_settings (discover_at) WHERE discover_at IS NOT NULL;

DROP FUNCTION IF EXISTS public.geocode_queue(integer);
CREATE FUNCTION public.geocode_queue(p_limit integer)
RETURNS TABLE (id uuid, user_id uuid, address text, attempts integer, look_up_source text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT q.id, q.user_id, q.address, q.attempts, q.look_up_source FROM (
    SELECT g.id, g.user_id, COALESCE(g.look_up, g.address) AS address, g.attempts::integer AS attempts, g.updated_at,
           CASE WHEN g.look_up IS NOT NULL THEN COALESCE(g.look_up_source, g.source) END AS look_up_source,
           row_number() OVER (PARTITION BY g.user_id ORDER BY g.updated_at, g.id) AS turn
    FROM public.geo_locations g
    WHERE (g.status = 'pending' OR g.look_up IS NOT NULL) AND g.attempts < 4 AND (g.retry_at IS NULL OR g.retry_at <= now())
  ) q ORDER BY q.turn, q.updated_at, q.id LIMIT GREATEST(1, LEAST(p_limit, 500));
$$;
REVOKE ALL ON FUNCTION public.geocode_queue(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.geocode_queue(integer) TO service_role;

-- Customers whose address field is not on the map yet or changed since it was
-- last compared (p_all: compare all of them again, the field setting changed).
DROP FUNCTION IF EXISTS public.field_contact_addresses(uuid, text[], uuid, integer);
CREATE OR REPLACE FUNCTION public.field_contact_addresses(p_user uuid, p_keys text[], p_all boolean, p_after uuid, p_limit integer)
RETURNS TABLE (contact_id uuid, fields jsonb, geo_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, c.variables, g.id FROM public.contacts c
  LEFT JOIN public.geo_locations g ON g.contact_id = c.id
  WHERE c.user_id = p_user AND (p_after IS NULL OR c.id > p_after)
    AND jsonb_typeof(c.variables) = 'object' AND c.variables ?| p_keys
    AND (g.id IS NULL OR ((g.source = 'address_field' OR g.status <> 'ok') AND (p_all OR c.updated_at > COALESCE(g.checked_at, g.updated_at))))
  ORDER BY c.id LIMIT GREATEST(1, LEAST(p_limit, 1000));
$$;
REVOKE ALL ON FUNCTION public.field_contact_addresses(uuid, text[], boolean, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.field_contact_addresses(uuid, text[], boolean, uuid, integer) TO service_role;

-- The same with the address of each customer's newest order.
CREATE INDEX IF NOT EXISTS idx_commerce_orders_contact_address ON public.commerce_orders (user_id, contact_id, created_at DESC) WHERE contact_id IS NOT NULL AND address IS NOT NULL;
DROP FUNCTION IF EXISTS public.field_order_addresses(uuid, uuid, integer);
CREATE FUNCTION public.field_order_addresses(p_user uuid, p_after uuid, p_limit integer)
RETURNS TABLE (contact_id uuid, address jsonb, geo_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.contact_id, o.address, g.id FROM (
    SELECT DISTINCT ON (x.contact_id) x.contact_id, to_jsonb(x.address) AS address, GREATEST(x.created_at, x.updated_at) AS changed_at
    FROM public.commerce_orders x
    WHERE x.user_id = p_user AND x.contact_id IS NOT NULL AND x.address IS NOT NULL AND (p_after IS NULL OR x.contact_id > p_after)
    ORDER BY x.contact_id, x.created_at DESC
  ) o LEFT JOIN public.geo_locations g ON g.contact_id = o.contact_id
  WHERE g.id IS NULL OR ((g.source IN ('order', 'address_field') OR g.status <> 'ok') AND o.changed_at > COALESCE(g.checked_at, g.updated_at))
  ORDER BY o.contact_id LIMIT GREATEST(1, LEAST(p_limit, 1000));
$$;
REVOKE ALL ON FUNCTION public.field_order_addresses(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.field_order_addresses(uuid, uuid, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.field_map_visits(p_user uuid)
RETURNS TABLE (contact_id uuid, last_visit_at timestamptz, open_id uuid, open_date date, open_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT v.contact_id, max(v.completed_at),
         (array_agg(v.id ORDER BY v.planned_date NULLS LAST, v.id) FILTER (WHERE v.status IN ('planned', 'in_progress')))[1],
         (array_agg(v.planned_date ORDER BY v.planned_date NULLS LAST, v.id) FILTER (WHERE v.status IN ('planned', 'in_progress')))[1],
         (array_agg(v.status ORDER BY v.planned_date NULLS LAST, v.id) FILTER (WHERE v.status IN ('planned', 'in_progress')))[1]
  FROM public.field_visits v
  WHERE v.user_id = p_user AND v.contact_id IS NOT NULL AND v.status IN ('planned', 'in_progress', 'done')
  GROUP BY v.contact_id ORDER BY v.contact_id;
$$;
REVOKE ALL ON FUNCTION public.field_map_visits(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.field_map_visits(uuid) TO service_role;

-- Minutes from a customer's first unanswered message to the first reply a
-- person typed (same rule as writtenBy(), lib/ai-review-core.ts), at most 24
-- hours each. Only replies in [p_from, p_to); the wait may have begun a day before.
CREATE OR REPLACE FUNCTION public.field_reply_times(p_user uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (member text, replies bigint, minutes double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH m AS (
    SELECT x.contact_id, x.created_at, x.id, x.direction = 'inbound' AS asked,
           CASE WHEN x.direction = 'outbound' THEN x.meta->>'sent_by' END AS who
    FROM public.messages x
    WHERE x.user_id = p_user AND x.contact_id IS NOT NULL AND x.campaign_id IS NULL
      AND x.created_at >= p_from - interval '1 day' AND x.created_at < p_to
      AND (x.direction = 'inbound' OR (x.direction = 'outbound' AND x.meta->>'sent_by' IS NOT NULL
        AND (x.meta->>'source' = 'live_chat' OR (x.meta->>'source' = 'support_reply' AND x.meta->>'automated' = 'false'))))
  ), g AS (
    SELECT m.*, count(m.who) OVER (PARTITION BY m.contact_id ORDER BY m.created_at, m.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS turn FROM m
  ), w AS (
    SELECT min(g.created_at) FILTER (WHERE g.asked) AS asked_at, max(g.who) AS who, max(g.created_at) FILTER (WHERE g.who IS NOT NULL) AS replied_at
    FROM g GROUP BY g.contact_id, g.turn
  )
  SELECT w.who, count(*), sum(LEAST(1440, extract(epoch FROM w.replied_at - w.asked_at) / 60))::double precision
  FROM w WHERE w.who IS NOT NULL AND w.asked_at IS NOT NULL AND w.replied_at >= p_from GROUP BY w.who ORDER BY w.who;
$$;
REVOKE ALL ON FUNCTION public.field_reply_times(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.field_reply_times(uuid, timestamptz, timestamptz) TO service_role;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'team_challenges' AND column_name = 'start_notified_at') THEN
    ALTER TABLE public.team_challenges ADD COLUMN start_notified_at timestamptz;
    -- Announced when they were created, until now.
    UPDATE public.team_challenges SET start_notified_at = created_at;
  END IF;
END $$;
ALTER TABLE public.team_challenges ADD COLUMN IF NOT EXISTS job_tried_at timestamptz;

NOTIFY pgrst, 'reload schema';
