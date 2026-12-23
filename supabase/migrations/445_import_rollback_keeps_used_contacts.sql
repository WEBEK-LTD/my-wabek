-- 445: Rolling back an import keeps the contacts that have been used since. Only
-- contacts.updated_at was checked, which a message, note, deal or file does not change:
-- the contact was deleted, with its conversation, notes and files. Idempotent.

-- Deleting a contact looks for its rows in every table that points at contacts. These
-- had no index for that, so every deleted contact read the whole table.
CREATE INDEX IF NOT EXISTS idx_conversation_assignments_contact ON public.conversation_assignments (contact_id);
CREATE INDEX IF NOT EXISTS idx_ai_reviews_contact               ON public.ai_reviews (contact_id);
CREATE INDEX IF NOT EXISTS idx_ai_agent_goals_contact           ON public.ai_agent_goals (contact_id);

-- Which of these contacts have a life of their own: any row that points at them (message,
-- conversation, note, task, deal, file, order, ticket …), or a detail no import sets.
-- Not counted: the notes of import p_job itself, and what WABEK makes for every contact
-- without anyone doing something (scores, duplicate checks, geocoding, journeys that pick
-- up contacts by themselves, the link to the same contact in a connected CRM).
CREATE OR REPLACE FUNCTION public.crm_contacts_in_use(p_owner uuid, p_ids uuid[], p_job uuid DEFAULT NULL)
RETURNS SETOF uuid
LANGUAGE plpgsql STABLE
SET search_path = public
AS $$
DECLARE
  rest uuid[] := ARRAY(SELECT c.id FROM contacts c WHERE c.user_id = p_owner AND c.id = ANY (p_ids));
  hit  uuid[];
  r    record;
BEGIN
  hit := ARRAY(SELECT c.id FROM contacts c
                WHERE c.id = ANY (rest)
                  AND (c.opted_out OR c.is_blocked OR c.ai_opted_out OR c.notes <> ''
                       OR c.owner_id IS NOT NULL OR c.company_id IS NOT NULL OR c.branch_id IS NOT NULL));
  FOR r IN
    SELECT x.rel, x.col,
           CASE WHEN EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = x.rel AND a.attname = 'user_id' AND NOT a.attisdropped)
                THEN 'user_id' ELSE 'owner_id' END AS account,
           CASE x.rel::text
             WHEN 'crm_notes'           THEN 'AND NOT EXISTS (SELECT 1 FROM contact_import_items i WHERE i.note_id = t.id AND i.job_id = $3)'
             WHEN 'geo_locations'       THEN 'AND t.source NOT IN (''address_field'', ''import'')'
             WHEN 'integration_records' THEN 'AND t.kind <> ''contact'''
             WHEN 'journey_enrolments'  THEN 'AND COALESCE(t.trigger_source, '''') NOT IN (''poll'', ''trigger.segment_entered'', ''trigger.tag_added'', ''trigger.date_field'')'
             ELSE '' END AS cond
      FROM crm_contact_columns() x
     WHERE x.rel::text NOT IN ('crm_customer_insights', 'crm_duplicate_dismissals', 'crm_automation_events', 'crm_automation_runs', 'journey_seen', 'journey_events')
  LOOP
    RETURN QUERY SELECT unnest(hit);
    rest := ARRAY(SELECT unnest(rest) EXCEPT SELECT unnest(hit));
    EXIT WHEN cardinality(rest) = 0;
    EXECUTE format('SELECT ARRAY(SELECT i FROM unnest($1) i WHERE EXISTS (SELECT 1 FROM %s t WHERE t.%I = i AND t.%I = $2 %s))', r.rel, r.col, r.account, r.cond)
      INTO hit USING rest, p_owner, p_job;
  END LOOP;
  RETURN QUERY SELECT i FROM unnest(hit) i WHERE i = ANY (rest);
END
$$;

-- Deletes the contacts import p_job created, except those in use: checked, copied to the
-- recycle bin (p_bin_days; null = the plan has none) and deleted in one step, so that a
-- message arriving meanwhile is not cut off from its contact. Returns how many were deleted.
CREATE OR REPLACE FUNCTION public.contact_import_delete(p_owner uuid, p_job uuid, p_ids uuid[], p_by uuid DEFAULT NULL, p_bin_days integer DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  gone uuid[];
  n    integer;
BEGIN
  gone := ARRAY(SELECT c.id FROM contacts c
                  JOIN contact_import_items i ON i.contact_id = c.id AND i.job_id = p_job AND i.action = 'created'
                 WHERE c.user_id = p_owner AND c.id = ANY (p_ids)
                   FOR UPDATE OF c);
  gone := ARRAY(SELECT unnest(gone) EXCEPT SELECT crm_contacts_in_use(p_owner, gone, p_job));
  IF p_bin_days IS NOT NULL THEN
    INSERT INTO recycle_bin (user_id, entity_type, entity_id, label, data, children, deleted_by, expires_at)
    SELECT p_owner, 'contact', c.id, NULLIF(left(concat_ws(' · ', NULLIF(c.name, ''), c.phone), 200), ''), to_jsonb(c),
           (SELECT jsonb_build_object('crm_notes', jsonb_agg(to_jsonb(m))) FROM crm_notes m WHERE m.contact_id = c.id HAVING count(*) > 0),
           p_by, now() + make_interval(days => p_bin_days)
      FROM contacts c WHERE c.id = ANY (gone);
  END IF;
  DELETE FROM contacts WHERE id = ANY (gone);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['crm_contacts_in_use(uuid, uuid[], uuid)', 'contact_import_delete(uuid, uuid, uuid[], uuid, integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
