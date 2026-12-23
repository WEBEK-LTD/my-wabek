-- 449: Deleting a pipeline used to delete its deals for good, whoever they
-- belonged to. Now every deal goes to the recycle bin first (same format as a
-- single deletion, plans with backups), and all of it happens or nothing does.
-- Additive and idempotent: safe to re-run.

-- p_bin_days = how long the copies are kept, NULL = no recycle bin in the plan.
-- Returns the number of deals deleted, NULL when the pipeline is not there.
CREATE OR REPLACE FUNCTION public.crm_delete_pipeline(p_user uuid, p_pipeline uuid, p_by uuid, p_bin_days integer)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
SET statement_timeout TO '25s'
AS $$
DECLARE
  was_default boolean;
  n           integer;
BEGIN
  -- The lock lets a deal that is being saved into the pipeline finish and keeps new ones out.
  SELECT is_default INTO was_default FROM crm_pipelines WHERE id = p_pipeline AND user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_bin_days IS NOT NULL THEN
    INSERT INTO recycle_bin (user_id, entity_type, entity_id, label, data, children, deleted_by, expires_at)
    SELECT p_user, 'deal', d.id, d.title, to_jsonb(d),
           jsonb_build_object(
             'crm_deal_activities', COALESCE((SELECT jsonb_agg(to_jsonb(a)) FROM crm_deal_activities a WHERE a.deal_id = d.id), '[]'::jsonb),
             'crm_notes', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM crm_notes x WHERE x.deal_id = d.id), '[]'::jsonb)),
           p_by, now() + make_interval(days => p_bin_days)
      FROM crm_deals d WHERE d.pipeline_id = p_pipeline;
  END IF;
  DELETE FROM crm_deals WHERE pipeline_id = p_pipeline;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM crm_pipelines WHERE id = p_pipeline;
  IF was_default THEN
    UPDATE crm_pipelines SET is_default = true
     WHERE id = (SELECT id FROM crm_pipelines WHERE user_id = p_user ORDER BY position, created_at LIMIT 1);
  END IF;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.crm_delete_pipeline(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_delete_pipeline(uuid, uuid, uuid, integer) TO service_role;

NOTIFY pgrst, 'reload schema';
