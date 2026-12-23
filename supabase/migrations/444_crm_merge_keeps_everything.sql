-- 444: Merging two customers loses nothing. crm_merge_contacts moved messages,
-- conversations, tasks, notes and stage history only: the delete at its end then
-- removed the other profile's files, warranties and running sequences, detached its
-- deals, tickets, orders and appointments, and threw its phone number away.
-- Same signature and result. Idempotent; changes no rows by itself.

-- How well contacts.phone reaches the person on WhatsApp: 3 a number with its country
-- code, 2 a WhatsApp id without a number ("…@lid"), 1 a number without a country code,
-- 0 the placeholder of another channel ("x-ig-…") or of an erased contact.
CREATE OR REPLACE FUNCTION public.crm_phone_rank(p_phone text)
RETURNS integer
LANGUAGE sql IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_phone LIKE '%@%' THEN 2
    WHEN COALESCE(p_phone, '') !~ '^[+0-9][0-9 ().-]*$' THEN 0
    WHEN regexp_replace(regexp_replace(p_phone, '\D', '', 'g'), '^00', '') ~ '^[1-9][0-9]{7,14}$' THEN 3
    ELSE 1
  END
$$;

-- Every column that says "this row belongs to contact X": the foreign keys to contacts
-- and the uuid columns named …contact_id that have none, read at run time so that
-- tables added later are covered. Left out, because they stay with the profile that goes:
--   contact_import_items          what an import did to exactly that profile (undo)
--   portal_sessions               a sign-in with that profile's number
--   crm_merge_log.merged_contact_id   who was merged
CREATE OR REPLACE FUNCTION public.crm_contact_columns()
RETURNS TABLE (rel regclass, col name, is_fk boolean)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT x.rel, x.col, x.is_fk
    FROM (
      SELECT c.oid::regclass AS rel, c.relname, a.attname AS col,
             EXISTS (SELECT 1 FROM pg_constraint k
                      WHERE k.contype = 'f' AND k.conrelid = c.oid AND k.confrelid = 'public.contacts'::regclass
                        AND a.attnum = ANY (k.conkey)) AS is_fk
        FROM pg_class c
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid = 'uuid'::regtype
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
    ) x
   WHERE (x.is_fk OR x.col ~ '(^|_)contact_id$')
     AND x.relname NOT IN ('contact_import_items', 'portal_sessions')
     AND (x.relname, x.col) <> ('crm_merge_log', 'merged_contact_id')
$$;

-- Points p_rel.p_col from one record at another. Where a unique key allows one row per
-- record, the row the target already has stays and the other one is dropped.
-- p_owner: only that account's rows (for columns without a foreign key and its index).
CREATE OR REPLACE FUNCTION public.crm_move_reference(p_rel regclass, p_col name, p_from uuid, p_to uuid, p_owner uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  own text := '';
  k   record;
BEGIN
  IF p_owner IS NOT NULL AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = p_rel AND attname = 'user_id' AND NOT attisdropped) THEN
    own := ' AND user_id = $3';
  END IF;
  FOR k IN
    SELECT COALESCE(' AND (' || pg_get_expr(i.indpred, i.indrelid) || ')', '') AS pred,
           (SELECT string_agg(pg_get_indexdef(i.indexrelid, n, true), ', ')
              FROM generate_series(1, i.indnkeyatts) n
             WHERE i.indkey[n - 1] <> a.attnum) AS rest
      FROM pg_index i
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attname = p_col
     WHERE i.indrelid = p_rel AND i.indisunique AND a.attnum = ANY (i.indkey)
  LOOP
    EXECUTE format('DELETE FROM %s WHERE %I = $1%s%s AND ', p_rel, p_col, own, k.pred)
      || CASE WHEN k.rest IS NULL
           THEN format('EXISTS (SELECT 1 FROM %s WHERE %I = $2%s)', p_rel, p_col, k.pred)
           ELSE format('(%s) IN (SELECT %s FROM %s WHERE %I = $2%s)', k.rest, k.rest, p_rel, p_col, k.pred)
         END
      USING p_from, p_to, p_owner;
  END LOOP;
  EXECUTE format('UPDATE %s SET %I = $2 WHERE %I = $1%s', p_rel, p_col, p_col, own) USING p_from, p_to, p_owner;
END
$$;

-- Folds p_other into p_primary and deletes it. p_patch: the values lib/crm/core.ts
-- mergePlan() chose (name, e-mail, tags, custom fields, stage …); what it leaves out is
-- filled here by the same rule: the kept contact wins, its empty values come from the other.
CREATE OR REPLACE FUNCTION public.crm_merge_contacts(p_owner uuid, p_primary uuid, p_other uuid, p_by uuid, p_patch jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  k         contacts;                  -- the kept contact
  o         contacts;                  -- the other one
  patch     jsonb := COALESCE(p_patch, '{}'::jsonb);
  k_num     text;
  o_num     text;
  new_phone text;
  new_num   text;
  spare     text;
  vars      jsonb;
  new_stage text;
  extra     record;
  conv      conversation_assignments;
  target    conversation_assignments;
  unread    timestamptz;
  acc       loyalty_accounts;
  acc_to    uuid;
BEGIN
  IF p_primary = p_other THEN RAISE EXCEPTION 'crm_merge: same contact'; END IF;
  SELECT * INTO k FROM contacts WHERE id = p_primary AND user_id = p_owner FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'crm_merge: contact not found'; END IF;
  SELECT * INTO o FROM contacts WHERE id = p_other AND user_id = p_owner FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'crm_merge: contact not found'; END IF;

  -- ── The contact itself ─────────────────────────────────────────────────────
  -- Phone: the one WhatsApp can reach. The same number written twice (00966… and
  -- 966…): the form WhatsApp reports, or the next message starts a new contact.
  k_num := regexp_replace(regexp_replace(k.phone, '\D', '', 'g'), '^00', '');
  o_num := regexp_replace(regexp_replace(o.phone, '\D', '', 'g'), '^00', '');
  new_phone := CASE
    WHEN crm_phone_rank(o.phone) > crm_phone_rank(k.phone) THEN o.phone
    WHEN crm_phone_rank(k.phone) = 3 AND k_num = o_num AND (o.phone = k_num OR k.phone LIKE '00%') THEN o.phone
    ELSE k.phone
  END;
  new_num := CASE WHEN crm_phone_rank(new_phone) IN (1, 3) THEN CASE WHEN new_phone = o.phone THEN o_num ELSE k_num END END;

  vars := CASE WHEN jsonb_typeof(patch->'variables') = 'object' THEN patch->'variables'
    ELSE (CASE WHEN jsonb_typeof(o.variables) = 'object' THEN o.variables ELSE '{}'::jsonb END)
      || COALESCE((SELECT jsonb_object_agg(e.key, e.value)
                     FROM jsonb_each(CASE WHEN jsonb_typeof(k.variables) = 'object' THEN k.variables ELSE '{}'::jsonb END) e
                    WHERE e.value NOT IN ('null'::jsonb, '""'::jsonb)), '{}'::jsonb) END;
  -- A second number or e-mail address goes to the first free phone_2, phone_3 … / email_2 …
  spare := CASE WHEN new_phone = o.phone THEN k.phone ELSE o.phone END;
  FOR extra IN
    SELECT 'phone_' AS key, spare AS value
     WHERE crm_phone_rank(spare) IN (1, 3)
       AND COALESCE(new_num, '') NOT LIKE '%' || ltrim(regexp_replace(spare, '\D', '', 'g'), '0')
    UNION ALL
    SELECT 'email_', o.email
     WHERE o.email <> '' AND lower(o.email) <> lower(COALESCE(NULLIF(patch->>'email', ''), NULLIF(k.email, ''), o.email))
  LOOP
    FOR n IN 2..20 LOOP
      EXIT WHEN vars->>(extra.key || n) = extra.value;
      IF COALESCE(vars->>(extra.key || n), '') = '' THEN
        vars := vars || jsonb_build_object(extra.key || n, extra.value);
        EXIT;
      END IF;
    END LOOP;
  END LOOP;

  new_stage := COALESCE(NULLIF(patch->>'lifecycle_stage', ''), k.lifecycle_stage);

  -- (user_id, phone) is unique: free the number before the kept contact takes it.
  IF new_phone = o.phone THEN UPDATE contacts SET phone = 'merged-' || p_other WHERE id = p_other; END IF;

  UPDATE contacts SET
    phone           = new_phone,
    name            = COALESCE(NULLIF(patch->>'name', ''), NULLIF(k.name, ''), NULLIF(o.name, '')),
    email           = COALESCE(NULLIF(patch->>'email', ''), NULLIF(k.email, ''), NULLIF(o.email, '')),
    tags            = CASE WHEN jsonb_typeof(patch->'tags') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(patch->'tags'))
                           ELSE ARRAY(SELECT t FROM unnest(k.tags || o.tags) WITH ORDINALITY u(t, n) GROUP BY t ORDER BY min(n)) END,
    variables       = vars,
    notes           = NULLIF(concat_ws(E'\n', NULLIF(k.notes, ''), NULLIF(NULLIF(o.notes, ''), k.notes)), ''),
    opted_out       = k.opted_out OR o.opted_out OR COALESCE((patch->>'opted_out')::boolean, false),
    is_blocked      = k.is_blocked OR o.is_blocked OR COALESCE((patch->>'is_blocked')::boolean, false),
    ai_opted_out    = COALESCE(k.ai_opted_out, false) OR COALESCE(o.ai_opted_out, false),
    lifecycle_stage = new_stage,
    lifecycle_changed_at = CASE WHEN new_stage IS DISTINCT FROM k.lifecycle_stage THEN o.lifecycle_changed_at ELSE k.lifecycle_changed_at END,
    lead_score      = COALESCE((patch->>'lead_score')::integer, GREATEST(k.lead_score, o.lead_score)),
    owner_id        = COALESCE(NULLIF(patch->>'owner_id', '')::uuid, k.owner_id, o.owner_id),
    company_id      = COALESCE(k.company_id, o.company_id),
    company_role    = CASE WHEN k.company_id IS NULL THEN COALESCE(o.company_role, k.company_role)
                           WHEN k.company_id = o.company_id THEN COALESCE(k.company_role, o.company_role)
                           ELSE k.company_role END,
    branch_id       = COALESCE(k.branch_id, o.branch_id),
    rfm_segment     = COALESCE(k.rfm_segment, o.rfm_segment),
    churn_risk      = COALESCE(k.churn_risk, o.churn_risk),
    source          = COALESCE(k.source, NULLIF(patch->>'source', ''), o.source),
    source_detail   = CASE WHEN k.source IS NOT NULL THEN k.source_detail ELSE COALESCE(NULLIF(patch->'source_detail', 'null'::jsonb), o.source_detail) END,
    is_sample       = k.is_sample AND o.is_sample,
    created_at      = LEAST(k.created_at, o.created_at),
    last_seen       = GREATEST(k.last_seen, o.last_seen),
    updated_at      = now()
  WHERE id = p_primary;

  -- The tags and the stage are not new for this person: their automations already ran.
  DELETE FROM crm_automation_events
   WHERE user_id = p_owner AND contact_id = p_primary AND kind IN ('tag_added', 'lifecycle_changed')
     AND created_at = now() AND processed_at IS NULL;

  -- ── Conversations: one per number and channel ──────────────────────────────
  FOR conv IN SELECT * FROM conversation_assignments WHERE owner_id = p_owner AND contact_id = p_other LOOP
    SELECT * INTO target FROM conversation_assignments c
     WHERE c.owner_id = p_owner AND c.contact_id = p_primary
       AND ((c.instance_id IS NOT DISTINCT FROM conv.instance_id AND c.channel_account_id IS NOT DISTINCT FROM conv.channel_account_id)
            OR c.instance_id = conv.instance_id OR c.channel_account_id = conv.channel_account_id)
     ORDER BY (c.instance_id IS NOT DISTINCT FROM conv.instance_id AND c.channel_account_id IS NOT DISTINCT FROM conv.channel_account_id) DESC
     LIMIT 1;
    IF NOT FOUND THEN
      UPDATE conversation_assignments SET contact_id = p_primary WHERE id = conv.id;
      CONTINUE;
    END IF;

    -- A message nobody has read stays unread (same matching as inbox_unread_counts).
    SELECT min(m.created_at) INTO unread
      FROM conversation_assignments c
      JOIN messages m ON m.user_id = p_owner AND m.contact_id = c.contact_id AND m.direction = 'inbound'
       AND (c.instance_id IS NULL OR m.instance_id = c.instance_id)
       AND (CASE WHEN c.channel_account_id IS NULL THEN m.channel = 'whatsapp' ELSE m.channel_account_id = c.channel_account_id END)
       AND m.created_at > COALESCE(c.last_read_at, '-infinity'::timestamptz)
     WHERE c.id IN (conv.id, target.id);

    UPDATE conversation_assignments c SET
      status          = CASE WHEN conv.status = 'open' OR c.status = 'spam' OR (conv.status = 'pending' AND c.status = 'resolved') THEN conv.status ELSE c.status END,
      resolved_at     = CASE WHEN conv.status = 'open' OR c.status = 'spam' OR (conv.status = 'pending' AND c.status = 'resolved') THEN conv.resolved_at ELSE c.resolved_at END,
      priority        = CASE WHEN array_position(ARRAY['low', 'normal', 'high', 'urgent'], conv.priority) > array_position(ARRAY['low', 'normal', 'high', 'urgent'], c.priority) THEN conv.priority ELSE c.priority END,
      assigned_to     = COALESCE(c.assigned_to, conv.assigned_to),
      tags            = ARRAY(SELECT t FROM unnest(c.tags || conv.tags) WITH ORDINALITY u(t, n) GROUP BY t ORDER BY min(n)),
      notes           = NULLIF(concat_ws(E'\n', NULLIF(c.notes, ''), NULLIF(NULLIF(conv.notes, ''), c.notes)), ''),
      last_message_at = GREATEST(c.last_message_at, conv.last_message_at),
      last_activity   = GREATEST(c.last_activity, conv.last_activity),
      last_read_at    = CASE WHEN unread IS NULL THEN GREATEST(c.last_read_at, conv.last_read_at) ELSE unread - interval '1 microsecond' END,
      updated_at      = now()
    WHERE c.id = target.id;

    -- Tasks, deals, tickets, surveys, assignments and the "no reply yet" watch.
    PERFORM crm_move_reference(f.conrelid, a.attname, conv.id, target.id)
       FROM pg_constraint f JOIN pg_attribute a ON a.attrelid = f.conrelid AND a.attnum = f.conkey[1]
      WHERE f.contype = 'f' AND f.confrelid = 'public.conversation_assignments'::regclass;
    UPDATE ai_agent_goals SET conversation_id = target.id WHERE user_id = p_owner AND conversation_id = conv.id;
    UPDATE recycle_bin SET data = data || jsonb_build_object('conversation_id', target.id)
     WHERE user_id = p_owner AND restored_at IS NULL AND data->>'conversation_id' = conv.id::text;
    DELETE FROM conversation_assignments WHERE id = conv.id;
  END LOOP;

  -- ── Rows where "the kept contact's row wins" would be wrong ────────────────
  -- Quality reviews are numbered per customer: the other's come after the kept ones.
  UPDATE ai_reviews SET
    contact_id = p_primary, conversation_key = p_owner || ':' || p_primary,
    review_version = review_version + COALESCE((SELECT max(r.review_version) FROM ai_reviews r WHERE r.owner_id = p_owner AND r.contact_id = p_primary), 0)
   WHERE owner_id = p_owner AND contact_id = p_other;

  -- Both in the same running sequence or journey: the one that got further goes on, so
  -- the person does not get the same messages twice.
  UPDATE crm_sequence_enrollments s SET
    status = 'stopped', stop_reason = 'contact_gone', next_run_at = NULL, finished_at = now(), updated_at = now()
    FROM crm_sequence_enrollments x
   WHERE s.status = 'active' AND x.status = 'active' AND s.sequence_id = x.sequence_id
     AND ((s.contact_id = p_other AND x.contact_id = p_primary AND s.next_step <= x.next_step)
          OR (s.contact_id = p_primary AND x.contact_id = p_other AND s.next_step < x.next_step));
  UPDATE journey_enrolments s SET
    status = 'cancelled', last_error = 'contact_merged', wait_until = NULL, locked_until = NULL, finished_at = now(), updated_at = now()
    FROM journey_enrolments x
   WHERE s.status IN ('active', 'waiting') AND x.status IN ('active', 'waiting') AND s.journey_id = x.journey_id
     AND ((s.contact_id = p_other AND x.contact_id = p_primary AND s.steps <= x.steps)
          OR (s.contact_id = p_primary AND x.contact_id = p_other AND s.steps < x.steps));

  -- A campaign message put off for both and already sent to one is done for both.
  UPDATE campaign_deferred_sends d SET done_at = x.done_at
    FROM campaign_deferred_sends x
   WHERE d.contact_id = p_primary AND x.contact_id = p_other AND x.campaign_id = d.campaign_id
     AND d.done_at IS NULL AND x.done_at IS NOT NULL;

  -- One first touch: the earliest. The other touch stays, as a later one.
  UPDATE crm_attributions a SET first_touch = false
   WHERE a.user_id = p_owner AND a.contact_id IN (p_primary, p_other) AND a.first_touch
     AND EXISTS (SELECT 1 FROM crm_attributions x
                  WHERE x.user_id = p_owner AND x.contact_id IN (p_primary, p_other) AND x.first_touch
                    AND (x.created_at, x.id) < (a.created_at, a.id));

  -- A map position beats an address that was not found; a running AI goal an expired one.
  DELETE FROM geo_locations g
   WHERE g.contact_id = p_primary AND g.lat IS NULL
     AND EXISTS (SELECT 1 FROM geo_locations x WHERE x.contact_id = p_other AND x.lat IS NOT NULL);
  DELETE FROM ai_agent_goals g
   WHERE g.user_id = p_owner AND g.contact_id = p_primary AND g.expires_at <= now()
     AND EXISTS (SELECT 1 FROM ai_agent_goals x WHERE x.user_id = p_owner AND x.contact_id = p_other AND x.expires_at > now());

  -- "Not duplicates" pairs, stored sorted: whoever is not the other is not the kept one either.
  INSERT INTO crm_duplicate_dismissals (user_id, contact_a, contact_b, created_at)
  SELECT d.user_id, LEAST(d.third, p_primary), GREATEST(d.third, p_primary), d.created_at
    FROM (SELECT user_id, created_at, CASE WHEN contact_a = p_other THEN contact_b ELSE contact_a END AS third
            FROM crm_duplicate_dismissals WHERE contact_a = p_other OR contact_b = p_other) d
   WHERE d.third <> p_primary
  ON CONFLICT DO NOTHING;
  DELETE FROM crm_duplicate_dismissals WHERE contact_a = p_other OR contact_b = p_other;

  -- Loyalty points are kept per phone number: both add up under the number that stays.
  FOR acc IN
    SELECT * FROM loyalty_accounts
     WHERE user_id = p_owner AND (contact_id IN (p_primary, p_other)
        OR (crm_phone_rank(k.phone) IN (1, 3) AND phone IN (k_num, '00' || k_num))
        OR (crm_phone_rank(o.phone) IN (1, 3) AND phone IN (o_num, '00' || o_num)))
     ORDER BY (phone = new_num) DESC NULLS LAST, (contact_id = p_primary) DESC NULLS LAST, created_at
       FOR UPDATE
  LOOP
    IF acc_to IS NULL THEN
      acc_to := acc.id;
      UPDATE loyalty_accounts SET contact_id = p_primary, phone = COALESCE(new_num, phone), updated_at = now() WHERE id = acc.id;
    ELSE
      UPDATE loyalty_transactions SET account_id = acc_to WHERE account_id = acc.id;
      UPDATE loyalty_accounts SET
        name = COALESCE(name, acc.name),
        points_balance = points_balance + acc.points_balance, lifetime_points = lifetime_points + acc.lifetime_points,
        total_spent = total_spent + acc.total_spent, orders_count = orders_count + acc.orders_count,
        last_order_at = GREATEST(last_order_at, acc.last_order_at), created_at = LEAST(created_at, acc.created_at)
       WHERE id = acc_to;
      DELETE FROM loyalty_accounts WHERE id = acc.id;
    END IF;
  END LOOP;

  -- ── Everything else ────────────────────────────────────────────────────────
  -- One row per contact, the kept contact's stays: AI insights, pending field suggestions
  -- and translation settings, price list, map position, running AI goal, A/B group and
  -- put-off message of a campaign, "already seen" marks of a journey, nightly insights.
  PERFORM crm_move_reference(c.rel, c.col, p_other, p_primary, CASE WHEN c.is_fk THEN NULL ELSE p_owner END)
     FROM crm_contact_columns() c;

  -- Contact ids inside JSON: records in the recycle bin, waiting jobs, links in the team chat.
  UPDATE recycle_bin SET data = data || jsonb_build_object('contact_id', p_primary)
   WHERE user_id = p_owner AND restored_at IS NULL AND data->>'contact_id' = p_other::text;
  UPDATE bot_scheduled_jobs SET payload = payload || jsonb_build_object('contact_id', p_primary)
   WHERE user_id = p_owner AND status = 'pending' AND payload->>'contact_id' = p_other::text;
  UPDATE ai_jobs SET payload = payload || jsonb_build_object('contact_id', p_primary)
   WHERE user_id = p_owner AND status = 'pending' AND payload->>'contact_id' = p_other::text;
  UPDATE team_chat_messages SET refs = replace(refs::text, p_other::text, p_primary::text)::jsonb
   WHERE user_id = p_owner AND refs @> jsonb_build_array(jsonb_build_object('type', 'contact', 'id', p_other));
  -- Clicks on tracked links are stored with the number only.
  UPDATE link_clicks c SET contact_phone = new_phone
    FROM tracked_links l
   WHERE l.user_id = p_owner AND c.link_id = l.id AND c.contact_phone = spare AND spare <> new_phone;

  DELETE FROM contacts WHERE id = p_other AND user_id = p_owner;

  INSERT INTO crm_merge_log (user_id, primary_contact_id, merged_contact_id, merged_snapshot, merged_by)
  VALUES (p_owner, p_primary, p_other, to_jsonb(o), p_by);
END;
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'crm_phone_rank(text)', 'crm_contact_columns()', 'crm_move_reference(regclass, name, uuid, uuid, uuid)',
    'crm_merge_contacts(uuid, uuid, uuid, uuid, jsonb)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
