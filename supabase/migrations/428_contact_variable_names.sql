-- 428: the contact variables an account really uses, for campaign texts. A
-- {{placeholder}} that no contact has a value for would go out blank, so a
-- campaign with one does not start until it is filled in. Additive and
-- idempotent.

-- Names with a value in at least one contact, most used first.
CREATE OR REPLACE FUNCTION public.contact_variable_names(p_owner uuid)
RETURNS TABLE (name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT v.key
  FROM public.contacts c
  CROSS JOIN LATERAL jsonb_each_text(CASE WHEN jsonb_typeof(c.variables) = 'object' THEN c.variables ELSE '{}'::jsonb END) v
  WHERE c.user_id = p_owner AND c.variables <> '{}'::jsonb AND btrim(COALESCE(v.value, '')) <> ''
  GROUP BY v.key
  ORDER BY count(*) DESC, v.key
  LIMIT 500
$$;

REVOKE ALL ON FUNCTION public.contact_variable_names(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.contact_variable_names(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
