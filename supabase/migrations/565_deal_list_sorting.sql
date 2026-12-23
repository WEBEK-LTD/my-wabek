-- The deals list is loaded in pages, so the database has to sort it. Three of
-- its columns are not stored on the deal: the place of its stage, the name of
-- its owner and the win probability (the deal's own, else the one of its stage).
-- PostgREST offers a function on a row as a column to sort by.
--
-- Additive and idempotent.

CREATE OR REPLACE FUNCTION public.stage_place(d public.crm_deals)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.position FROM crm_stages s WHERE s.id = d.stage_id
$$;

CREATE OR REPLACE FUNCTION public.owner_name(d public.crm_deals)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT lower(coalesce(nullif(u.name, ''), u.email)) FROM users u WHERE u.id = d.owner_member_id
$$;

CREATE OR REPLACE FUNCTION public.win_probability(d public.crm_deals)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE d.status WHEN 'won' THEN 100 WHEN 'lost' THEN 0
    ELSE coalesce(d.probability, (SELECT s.probability FROM crm_stages s WHERE s.id = d.stage_id), 0) END::integer
$$;

REVOKE ALL ON FUNCTION public.stage_place(public.crm_deals), public.owner_name(public.crm_deals), public.win_probability(public.crm_deals) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stage_place(public.crm_deals), public.owner_name(public.crm_deals), public.win_probability(public.crm_deals) TO service_role;

NOTIFY pgrst, 'reload schema';
