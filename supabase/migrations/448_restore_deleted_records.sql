-- 448: A record comes back from the recycle bin in one transaction, as the
-- record it was. Re-inserting it through the API ran the "deal created"
-- trigger, so automations (WhatsApp messages included) and owner assignment
-- started again; a contact without its journey_seen rows entered running
-- journeys a second time; an overdue reminder went out late; and a deal whose
-- pipeline was deleted could not come back at all.
-- Additive and idempotent: safe to re-run.

-- Inserts rows saved as jsonb. A reference to a row deleted since then is
-- cleared, as its foreign key (ON DELETE SET NULL) would have done; a row whose
-- parent is gone is left out. Columns added after the copy was made keep their
-- default. Returns the number of rows inserted.
CREATE OR REPLACE FUNCTION public.governance_put_back(p_user uuid, p_table regclass, p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  saved jsonb;
  ref   record;
  cols  text;
  alive boolean;
  n     integer := 0;
BEGIN
  <<each_row>>
  FOR saved IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    saved := saved || jsonb_build_object('user_id', p_user);
    FOR ref IN
      SELECT a.attname AS col, c.confrelid::regclass AS target, t.attname AS target_col, c.confdeltype = 'n' AS clears
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid  AND a.attnum = c.conkey[1]
        JOIN pg_attribute t ON t.attrelid = c.confrelid AND t.attnum = c.confkey[1]
       WHERE c.conrelid = p_table AND c.contype = 'f' AND cardinality(c.conkey) = 1
    LOOP
      CONTINUE WHEN saved ->> ref.col IS NULL;
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1)', ref.target, ref.target_col)
        INTO alive USING (saved ->> ref.col)::uuid;
      CONTINUE WHEN alive;
      CONTINUE each_row WHEN NOT ref.clears;
      saved := saved || jsonb_build_object(ref.col, NULL);
    END LOOP;
    SELECT string_agg(quote_ident(attname), ', ') INTO cols
      FROM pg_attribute
     WHERE attrelid = p_table AND attnum > 0 AND NOT attisdropped AND attgenerated = '' AND saved ? attname;
    EXECUTE format('INSERT INTO %1$s (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::%1$s, $1)', p_table, cols) USING saved;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- Restores one item of the recycle bin with its timeline and notes. Answers
-- {entity_type, entity_id, moved_to} or {error: not_found | expired | restore_conflict};
-- moved_to {pipeline, stage} is set when the deal's own stage no longer exists.
CREATE OR REPLACE FUNCTION public.governance_restore_item(p_user uuid, p_item uuid, p_by uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  item     recycle_bin;
  saved    jsonb;
  place    record;
  moved    jsonb;
  children jsonb;
  child    text;
BEGIN
  SELECT * INTO item FROM recycle_bin WHERE id = p_item AND user_id = p_user AND restored_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF item.expires_at < now() THEN RETURN jsonb_build_object('error', 'expired'); END IF;
  saved := item.data;
  children := CASE WHEN jsonb_typeof(item.children) = 'object' THEN item.children ELSE '{}'::jsonb END;

  IF item.entity_type = 'deal' AND NOT EXISTS (
    SELECT 1 FROM crm_stages s
     WHERE s.id = (saved ->> 'stage_id')::uuid AND s.pipeline_id = (saved ->> 'pipeline_id')::uuid AND s.user_id = p_user
  ) THEN
    SELECT s.id AS stage_id, s.name AS stage, p.id AS pipeline_id, p.name AS pipeline INTO place
      FROM crm_stages s JOIN crm_pipelines p ON p.id = s.pipeline_id
     WHERE p.user_id = p_user
     ORDER BY p.id = (saved ->> 'pipeline_id')::uuid DESC, p.is_default DESC, p.position, p.created_at, s.position
     LIMIT 1;
    IF NOT FOUND THEN RETURN jsonb_build_object('error', 'restore_conflict'); END IF;
    saved := saved || jsonb_build_object('pipeline_id', place.pipeline_id, 'stage_id', place.stage_id);
    moved := jsonb_build_object('pipeline', place.pipeline, 'stage', place.stage);
  END IF;

  -- A reminder whose time passed while the task was deleted is not sent late.
  IF item.entity_type = 'task' AND (saved ->> 'remind_at')::timestamptz < now() AND saved ->> 'reminder_sent_at' IS NULL THEN
    saved := saved || jsonb_build_object('reminder_sent_at', now());
  END IF;

  IF governance_put_back(p_user, CASE item.entity_type
       WHEN 'deal' THEN 'crm_deals' WHEN 'contact' THEN 'contacts' WHEN 'task' THEN 'crm_tasks' ELSE 'helpdesk_tickets'
     END::regclass, jsonb_build_array(saved)) = 0 THEN
    RETURN jsonb_build_object('error', 'restore_conflict');
  END IF;

  FOREACH child IN ARRAY CASE item.entity_type
    WHEN 'deal' THEN ARRAY['crm_deal_activities', 'crm_notes'] WHEN 'ticket' THEN ARRAY['helpdesk_ticket_events']
    WHEN 'contact' THEN ARRAY['journey_seen'] ELSE '{}'::text[] END
  LOOP
    PERFORM governance_put_back(p_user, child::regclass, COALESCE(children -> child, '[]'::jsonb));
  END LOOP;

  IF item.entity_type = 'deal' THEN
    -- The insert trigger just queued "deal created" for a deal that is not new.
    DELETE FROM crm_automation_events WHERE deal_id = item.entity_id AND processed_at IS NULL AND created_at = now();
  ELSIF item.entity_type = 'contact' AND NOT children ? 'journey_seen' THEN
    -- A copy without these rows: the contact counts as already there for every
    -- journey that starts by itself, so none of them takes it for a new entry.
    INSERT INTO journey_seen (journey_id, user_id, contact_id)
    SELECT j.id, p_user, item.entity_id FROM journeys j
     WHERE j.user_id = p_user
       AND (j.trigger_type = 'trigger.segment_entered'
            OR (j.trigger_type = 'trigger.tag_added' AND saved -> 'tags' ? (j.trigger_config ->> 'tag')))
    ON CONFLICT DO NOTHING;
  END IF;

  UPDATE recycle_bin SET restored_at = now(), restored_by = p_by WHERE id = item.id;
  RETURN jsonb_build_object('entity_type', item.entity_type, 'entity_id', item.entity_id, 'moved_to', moved);
END $$;

REVOKE ALL ON FUNCTION public.governance_put_back(uuid, regclass, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.governance_restore_item(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.governance_put_back(uuid, regclass, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.governance_restore_item(uuid, uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
