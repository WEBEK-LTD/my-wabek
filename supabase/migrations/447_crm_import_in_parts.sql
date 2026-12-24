-- 447: Companies and custom object records are imported in parts of 500 rows.
-- crm_match_companies finds the known companies of a part in one call instead of one
-- call per row. removed_fields: the values of a removed object field stay in the
-- records, so the object has to remember the field: its key is not given to another
-- field, and adding the same field again brings the values back.

ALTER TABLE public.crm_object_types ADD COLUMN IF NOT EXISTS removed_fields jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Companies with one of these domains, and the oldest company with each of these names
-- (name_no = position in p_names; the case of the letters does not matter).
CREATE OR REPLACE FUNCTION public.crm_match_companies(p_user uuid, p_domains text[], p_names text[])
RETURNS TABLE (id uuid, domain text, name_no integer)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT c.id, c.domain, NULL::integer
    FROM crm_companies c
   WHERE c.user_id = p_user AND c.domain = ANY (p_domains)
  UNION ALL
  (SELECT DISTINCT ON (n.no) c.id, NULL::text, n.no::integer
     FROM unnest(p_names) WITH ORDINALITY AS n(name, no)
     JOIN crm_companies c ON c.user_id = p_user AND lower(c.name) = lower(n.name)
    ORDER BY n.no, c.created_at, c.id)
$$;
REVOKE ALL ON FUNCTION public.crm_match_companies(uuid, text[], text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_match_companies(uuid, text[], text[]) TO service_role;

NOTIFY pgrst, 'reload schema';
