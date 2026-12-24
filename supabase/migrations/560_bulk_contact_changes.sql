-- Customers list: bulk changes that finish, and titles of custom object records.
--
-- 1. Setting a custom field, tags or the lifecycle stage of thousands of
--    customers wrote one request per different customer (their custom fields
--    and tags differ), so 5,000 of them ran into the time limit and stayed
--    half done. These functions change up to a few thousand in one statement
--    and return how many really changed.
-- 2. Another "title field" of a custom object left the old titles on all its
--    records. crm_retitle_records writes them again.
--
-- Additive and idempotent.

CREATE OR REPLACE FUNCTION public.crm_bulk_set_field(p_owner uuid, p_ids uuid[], p_key text, p_value text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE n integer;
BEGIN
  -- An empty value removes the field; a customer keeps at most 100 fields.
  UPDATE contacts c
     SET variables = CASE WHEN p_value IS NULL THEN v.cur - p_key ELSE v.cur || jsonb_build_object(p_key, p_value) END,
         updated_at = now()
    FROM (SELECT id, CASE WHEN jsonb_typeof(variables) = 'object' THEN variables ELSE '{}'::jsonb END AS cur
            FROM contacts WHERE user_id = p_owner AND id = ANY (p_ids)) v
   WHERE c.id = v.id
     AND CASE WHEN p_value IS NULL THEN v.cur ? p_key
              ELSE v.cur ->> p_key IS DISTINCT FROM p_value
                   AND (v.cur ? p_key OR (SELECT count(*) FROM jsonb_object_keys(v.cur)) < 100) END;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_bulk_tags(p_owner uuid, p_ids uuid[], p_add text[], p_remove text[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE n integer;
BEGIN
  -- The order of the tags stays; new ones come last, up to 100 per customer.
  UPDATE contacts c
     SET tags = v.next, updated_at = now()
    FROM (SELECT x.id, COALESCE((
                   SELECT array_agg(t.tag ORDER BY t.pos)
                     FROM (SELECT u.tag, min(u.pos) AS pos
                             FROM unnest(COALESCE(x.tags, '{}') || COALESCE(p_add, '{}')) WITH ORDINALITY u(tag, pos)
                            WHERE NOT (u.tag = ANY (COALESCE(p_remove, '{}')))
                            GROUP BY u.tag ORDER BY min(u.pos)
                            LIMIT GREATEST(100, COALESCE(cardinality(x.tags), 0))) t), '{}') AS next
            FROM contacts x WHERE x.user_id = p_owner AND x.id = ANY (p_ids)) v
   WHERE c.id = v.id AND COALESCE(c.tags, '{}') IS DISTINCT FROM v.next;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

-- The stage and its history belong together: both are written or none.
CREATE OR REPLACE FUNCTION public.crm_set_lifecycle(p_owner uuid, p_ids uuid[], p_stage text, p_by uuid, p_reason text)
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH old AS (
    SELECT id, lifecycle_stage FROM contacts
     WHERE user_id = p_owner AND id = ANY (p_ids) AND lifecycle_stage IS DISTINCT FROM p_stage
     FOR UPDATE
  ), changed AS (
    UPDATE contacts c SET lifecycle_stage = p_stage, lifecycle_changed_at = now(), updated_at = now()
      FROM old WHERE c.id = old.id RETURNING c.id
  ), history AS (
    INSERT INTO crm_lifecycle_history (user_id, contact_id, from_stage, to_stage, changed_by, reason)
    SELECT p_owner, id, lifecycle_stage, p_stage, p_by, p_reason FROM old
  )
  SELECT count(*)::integer FROM changed
$$;

-- p_keys: the title field first, then the other fields in their order (the first one with a value counts).
CREATE OR REPLACE FUNCTION public.crm_retitle_records(p_owner uuid, p_type uuid, p_keys text[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE n integer;
BEGIN
  UPDATE crm_object_records r SET title = v.title
    FROM (SELECT x.id, left(COALESCE((
                   SELECT x."values" ->> k.key FROM unnest(p_keys) WITH ORDINALITY k(key, pos)
                    WHERE COALESCE(x."values" ->> k.key, '') <> '' ORDER BY k.pos LIMIT 1), ''), 300) AS title
            FROM crm_object_records x WHERE x.user_id = p_owner AND x.type_id = p_type) v
   WHERE r.id = v.id AND r.title IS DISTINCT FROM v.title;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_set_field(uuid, uuid[], text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_bulk_tags(uuid, uuid[], text[], text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_set_lifecycle(uuid, uuid[], text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_retitle_records(uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_set_field(uuid, uuid[], text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_bulk_tags(uuid, uuid[], text[], text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_set_lifecycle(uuid, uuid[], text, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_retitle_records(uuid, uuid, text[]) TO service_role;

NOTIFY pgrst, 'reload schema';
