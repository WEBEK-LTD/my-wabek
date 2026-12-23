-- 573: A restored customer comes back with chats, notes, tasks and deals.
--
-- 1. Deleting a contact deletes its conversations, notes, files and other rows
--    that belong to it, and clears the contact on messages, deals, tickets and
--    orders. The copy in the recycle bin held only the contact itself, so a
--    restored contact stood alone and nothing said so.
-- 2. governance_bin() now makes every copy (contact, deal, task, ticket; one or
--    many): the rows the database deletes with the record (children) and which
--    rows only lose their link to it (links). It reads both from the foreign
--    keys, so a table added later is kept too.
-- 3. A restore puts the rows back and links again what nobody has linked to
--    something else in the meantime. Work queues and sign-ins of the customer
--    are not kept, and a running sequence comes back stopped: nothing is sent late.
-- Additive and idempotent: safe to re-run.

ALTER TABLE public.recycle_bin ADD COLUMN IF NOT EXISTS links jsonb;

-- Copies records into the recycle bin. Call it in the same transaction as the
-- delete, or right before it. Returns the number of copies.
CREATE OR REPLACE FUNCTION public.governance_bin(p_user uuid, p_entity text, p_ids uuid[], p_by uuid, p_until timestamptz)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  -- Sending queues, the "no reply yet" watch and portal sign-ins: never wanted back.
  skip  CONSTANT text[] := ARRAY['portal_sessions', 'journey_entries', 'campaign_deferred_sends', 'crm_noreply_watch'];
  root  regclass := CASE p_entity WHEN 'contact' THEN 'contacts' WHEN 'deal' THEN 'crm_deals' WHEN 'task' THEN 'crm_tasks' WHEN 'ticket' THEN 'helpdesk_tickets' END::regclass;
  items uuid[];
  ref   record;
  sub   record;
  saved text;
BEGIN
  IF root IS NULL THEN RAISE EXCEPTION 'unknown record type %', p_entity; END IF;
  EXECUTE format($q$
    WITH gone AS (SELECT r.id, to_jsonb(r) AS d FROM %s r WHERE r.user_id = $1 AND r.id = ANY ($2) FOR UPDATE),
    kept AS (
      INSERT INTO recycle_bin (user_id, entity_type, entity_id, label, data, children, links, deleted_by, expires_at)
      SELECT $1, $3, id,
             NULLIF(left(CASE $3 WHEN 'contact' THEN concat_ws(' · ', NULLIF(d ->> 'name', ''), NULLIF(d ->> 'phone', ''))
                                 WHEN 'ticket' THEN d ->> 'subject' ELSE d ->> 'title' END, 200), ''),
             d, CASE WHEN $3 = 'contact' THEN '{"journey_seen": []}'::jsonb ELSE '{}'::jsonb END, '[]'::jsonb, $4, $5
        FROM gone
      RETURNING id)
    SELECT array_agg(id) FROM kept $q$, root)
    INTO items USING p_user, p_ids, p_entity, p_by, p_until;
  IF items IS NULL THEN RETURN 0; END IF;

  FOR ref IN
    SELECT c.conrelid AS oid, c.conrelid::regclass AS tbl, c.conrelid::regclass::text AS name, a.attname AS col, c.confdeltype = 'c' AS belongs
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
     WHERE c.contype = 'f' AND c.confrelid = root AND cardinality(c.conkey) = 1 AND c.confdeltype IN ('c', 'n')
       AND c.conrelid::regclass::text <> ALL (skip)
     ORDER BY 3, 4
  LOOP
    IF NOT ref.belongs THEN
      EXECUTE format($q$
        UPDATE recycle_bin b SET links = b.links || jsonb_build_object('table', $3, 'column', $4, 'to', x.root, 'ids', x.ids)
          FROM (SELECT t.%2$I AS root, jsonb_agg(t.id) AS ids FROM %1$s t WHERE t.%2$I = ANY ($1) GROUP BY 1) x
         WHERE b.id = ANY ($2) AND b.entity_id = x.root $q$, ref.tbl, ref.col)
        USING p_ids, items, ref.name, ref.col;
      CONTINUE;
    END IF;

    saved := CASE ref.name WHEN 'crm_sequence_enrollments' THEN
      $q$to_jsonb(t) || CASE WHEN t.status = 'active' THEN jsonb_build_object('status', 'stopped', 'stop_reason', 'contact_gone', 'next_run_at', NULL, 'finished_at', now()) ELSE '{}'::jsonb END$q$
      ELSE 'to_jsonb(t)' END;
    EXECUTE format($q$
      UPDATE recycle_bin b SET children = b.children || jsonb_build_object($3, COALESCE(b.children -> $3, '[]'::jsonb) || x.saved)
        FROM (SELECT t.%2$I AS root, jsonb_agg(%3$s) AS saved FROM %1$s t WHERE t.%2$I = ANY ($1) GROUP BY 1) x
       WHERE b.id = ANY ($2) AND b.entity_id = x.root $q$, ref.tbl, ref.col, saved)
      USING p_ids, items, ref.name;

    -- What hangs on those rows: deals of a deleted conversation, deliveries of a sequence.
    FOR sub IN
      SELECT c.conrelid::regclass AS tbl, c.conrelid::regclass::text AS name, a.attname AS col, k.attname AS key, c.confdeltype = 'c' AS belongs
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid  AND a.attnum = c.conkey[1]
        JOIN pg_attribute k ON k.attrelid = c.confrelid AND k.attnum = c.confkey[1]
       WHERE c.contype = 'f' AND c.confrelid = ref.oid AND c.conrelid <> ref.oid AND cardinality(c.conkey) = 1 AND c.confdeltype IN ('c', 'n')
         AND c.conrelid::regclass::text <> ALL (skip)
       ORDER BY 2, 3
    LOOP
      IF sub.belongs THEN
        -- A row that belongs to the record as well was copied with it.
        CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint c WHERE c.contype = 'f' AND c.conrelid = sub.tbl AND c.confrelid = root AND c.confdeltype = 'c');
        EXECUTE format($q$
          UPDATE recycle_bin b SET children = b.children || jsonb_build_object($3, COALESCE(b.children -> $3, '[]'::jsonb) || x.saved)
            FROM (SELECT p.%3$I AS root, jsonb_agg(to_jsonb(t)) AS saved FROM %1$s t JOIN %4$s p ON p.%5$I = t.%2$I WHERE p.%3$I = ANY ($1) GROUP BY 1) x
           WHERE b.id = ANY ($2) AND b.entity_id = x.root $q$, sub.tbl, sub.col, ref.col, ref.tbl, sub.key)
          USING p_ids, items, sub.name;
      ELSE
        EXECUTE format($q$
          UPDATE recycle_bin b SET links = b.links || x.links
            FROM (SELECT y.root, jsonb_agg(jsonb_build_object('table', $3, 'column', $4, 'of', $5, 'to', y.parent, 'ids', y.ids)) AS links
                    FROM (SELECT p.%3$I AS root, p.%5$I AS parent, jsonb_agg(t.id) AS ids
                            FROM %1$s t JOIN %4$s p ON p.%5$I = t.%2$I WHERE p.%3$I = ANY ($1) GROUP BY 1, 2) y
                   GROUP BY 1) x
           WHERE b.id = ANY ($2) AND b.entity_id = x.root $q$, sub.tbl, sub.col, ref.col, ref.tbl, sub.key)
          USING p_ids, items, sub.name, sub.col, ref.name;
      END IF;
    END LOOP;
  END LOOP;
  RETURN cardinality(items);
END $$;

-- As in 448, and with p_skip a row that exists again (the same conversation of a
-- channel, written to in the meantime) is left as it is instead of stopping the restore.
DROP FUNCTION IF EXISTS public.governance_put_back(uuid, regclass, jsonb);
CREATE OR REPLACE FUNCTION public.governance_put_back(p_user uuid, p_table regclass, p_rows jsonb, p_skip boolean DEFAULT false)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  saved jsonb;
  ref   record;
  cols  text;
  alive boolean;
  one   integer;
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
    EXECUTE format('INSERT INTO %1$s (%2$s) OVERRIDING SYSTEM VALUE SELECT %2$s FROM jsonb_populate_record(NULL::%1$s, $1) %3$s',
                   p_table, cols, CASE WHEN p_skip THEN 'ON CONFLICT DO NOTHING' END) USING saved;
    GET DIAGNOSTICS one = ROW_COUNT;
    n := n + one;
  END LOOP;
  RETURN n;
END $$;

-- Restores one item of the recycle bin with everything kept in its copy. Answers
-- {entity_type, entity_id, moved_to, complete} or {error: not_found | expired | restore_conflict};
-- moved_to {pipeline, stage} is set when the deal's own stage no longer exists,
-- complete is false for a copy made before 573 (without links).
CREATE OR REPLACE FUNCTION public.governance_restore_item(p_user uuid, p_item uuid, p_by uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
SET statement_timeout TO '25s'
AS $$
DECLARE
  item     recycle_bin;
  saved    jsonb;
  place    record;
  moved    jsonb;
  children jsonb;
  waiting  text[];
  ready    text[];
  child    text;
  link     jsonb;
  id_type  text;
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

  -- The rows that belong to it, a table after the ones it refers to.
  waiting := ARRAY(SELECT k FROM jsonb_object_keys(children) k WHERE to_regclass(k) IS NOT NULL ORDER BY k);
  WHILE cardinality(waiting) > 0 LOOP
    ready := ARRAY(SELECT w FROM unnest(waiting) w WHERE NOT EXISTS (
      SELECT 1 FROM pg_constraint c
       WHERE c.contype = 'f' AND c.conrelid = to_regclass(w) AND c.confrelid <> c.conrelid AND c.confrelid::regclass::text = ANY (waiting)));
    IF cardinality(ready) = 0 THEN ready := waiting; END IF;
    FOREACH child IN ARRAY ready LOOP
      PERFORM governance_put_back(p_user, child::regclass, children -> child, true);
    END LOOP;
    waiting := ARRAY(SELECT w FROM unnest(waiting) w WHERE w <> ALL (ready));
  END LOOP;

  -- The rows that only lost their link, unless they have a new one.
  FOR link IN SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(item.links) = 'array' THEN item.links ELSE '[]'::jsonb END) LOOP
    SELECT format_type(i.atttypid, i.atttypmod) INTO id_type
      FROM pg_attribute i JOIN pg_attribute c ON c.attrelid = i.attrelid AND c.attname = link ->> 'column' AND NOT c.attisdropped
     WHERE i.attrelid = to_regclass(link ->> 'table') AND i.attname = 'id';
    CONTINUE WHEN NOT FOUND;
    EXECUTE format('UPDATE %1$s t SET %2$I = $1 WHERE t.id = ANY (ARRAY(SELECT jsonb_array_elements_text($2))::%3$s[]) AND t.%2$I IS NULL %4$s',
                   to_regclass(link ->> 'table'), link ->> 'column', id_type,
                   CASE WHEN link ? 'of' THEN format('AND EXISTS (SELECT 1 FROM %s p WHERE p.id = $1)', to_regclass(link ->> 'of')) END)
      USING (link ->> 'to')::uuid, link -> 'ids';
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

  -- The restored rows live in their tables again: no second copy of personal data.
  UPDATE recycle_bin SET restored_at = now(), restored_by = p_by, children = NULL, links = NULL WHERE id = item.id;
  RETURN jsonb_build_object('entity_type', item.entity_type, 'entity_id', item.entity_id, 'moved_to', moved, 'complete', item.links IS NOT NULL);
END $$;

-- The deletions of many records at once (409, 445, 449) make the same copies.
CREATE OR REPLACE FUNCTION public.contacts_bulk_delete(p_user uuid, p_ids uuid[], p_by uuid, p_keep_until timestamptz)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
SET statement_timeout TO '25s'
AS $$
DECLARE n integer;
BEGIN
  IF p_keep_until IS NOT NULL THEN PERFORM governance_bin(p_user, 'contact', p_ids, p_by, p_keep_until); END IF;
  DELETE FROM contacts WHERE user_id = p_user AND id = ANY (p_ids);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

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
    PERFORM governance_bin(p_owner, 'contact', gone, p_by, now() + make_interval(days => p_bin_days));
  END IF;
  DELETE FROM contacts WHERE id = ANY (gone);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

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
    PERFORM governance_bin(p_user, 'deal', ARRAY(SELECT id FROM crm_deals WHERE pipeline_id = p_pipeline), p_by, now() + make_interval(days => p_bin_days));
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

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['governance_bin(uuid, text, uuid[], uuid, timestamptz)', 'governance_put_back(uuid, regclass, jsonb, boolean)',
                           'governance_restore_item(uuid, uuid, uuid)', 'contacts_bulk_delete(uuid, uuid[], uuid, timestamptz)',
                           'contact_import_delete(uuid, uuid, uuid[], uuid, integer)', 'crm_delete_pipeline(uuid, uuid, uuid, integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
