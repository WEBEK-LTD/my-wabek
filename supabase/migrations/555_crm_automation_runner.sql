-- 555: CRM automation — the every-minute runner loses nothing and serves every account.
-- Additive and idempotent.
--
-- 1. Events were marked processed before they ran: a run that was cut off lost the rest of its
--    batch, and one account's import held up the others. They are now claimed for two minutes
--    (claimed_at) and marked processed one by one; accounts take turns.
-- 2. The scans for "not moved for N days", "task overdue" and "customer does not reply" loaded the
--    100 newest rows and then left out the ones that were done, so the rest were never reached.
--    crm_rule_due() returns only what is still to do.
-- 3. Saving the steps of a sequence moved the people inside it to another step.
-- 4. A new contact that arrives with a tag starts the "tag added" rules too.
-- 5. A conversation that is resolved no longer waits for a reply.

ALTER TABLE public.crm_automation_events ADD COLUMN IF NOT EXISTS claimed_at timestamptz;
-- The customer's message that started the wait: an automatic step that answers it ends the wait.
ALTER TABLE public.crm_noreply_watch ADD COLUMN IF NOT EXISTS message_id uuid;
CREATE INDEX IF NOT EXISTS idx_crm_noreply_watch_message ON public.crm_noreply_watch (message_id) WHERE message_id IS NOT NULL;

-- ── Events ───────────────────────────────────────────────────────────────────
-- Events that keep failing go last, so they do not hold back the others of their account.
CREATE OR REPLACE FUNCTION public.crm_automation_claim_events(p_limit integer DEFAULT 40, p_share integer DEFAULT 10)
RETURNS SETOF public.crm_automation_events
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
  UPDATE crm_automation_events e
     SET claimed_at = now(), attempts = e.attempts + 1
   WHERE e.id IN (
     SELECT t.id FROM (
       SELECT p.id, row_number() OVER (PARTITION BY p.user_id ORDER BY (p.attempts > 5), p.id) AS turn
         FROM crm_automation_events p
        WHERE p.processed_at IS NULL AND (p.claimed_at IS NULL OR p.claimed_at < now() - interval '2 minutes')) t
      WHERE t.turn <= p_share
      ORDER BY t.turn, t.id
      LIMIT p_limit)
     AND e.processed_at IS NULL AND (e.claimed_at IS NULL OR e.claimed_at < now() - interval '2 minutes')
  RETURNING e.*
$$;

-- ── Time triggers ────────────────────────────────────────────────────────────
-- What a "not moved" / "overdue" / "no reply" rule still has to run for, the oldest first.
-- `p_sources`: meta.source values of messages a person or the account's API sent
-- (OUR_SOURCES in lib/crm-automation/logic.ts; the same test as isOurMessage()).
-- `resume`: the run was cut off halfway and goes on after the actions it already did.
CREATE OR REPLACE FUNCTION public.crm_rule_due(p_rule uuid, p_sources text[], p_limit integer DEFAULT 20)
RETURNS TABLE (deal_id uuid, contact_id uuid, task_id uuid, dedupe_key text, resume boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE
  r     crm_automation_rules%ROWTYPE;
  cfg   jsonb;
  days  interval;
  since timestamptz; -- nothing older than this
BEGIN
  SELECT * INTO r FROM crm_automation_rules WHERE id = p_rule;
  IF NOT FOUND THEN RETURN; END IF;
  cfg := COALESCE(r.trigger_config, '{}'::jsonb);
  days := make_interval(days => GREATEST(1, COALESCE((cfg->>'days')::integer, CASE WHEN r.trigger = 'deal_idle' THEN 7 ELSE 3 END)));
  since := now() - days - interval '3 days';

  IF r.trigger = 'deal_idle' THEN
    -- `from`: when the rule was set up, or 1970 when the deals already stuck are included.
    IF NULLIF(cfg->>'from', '') IS NOT NULL THEN since := (cfg->>'from')::timestamptz - days; END IF;
    RETURN QUERY
      SELECT d.id, d.contact_id, NULL::uuid, k.key, x.id IS NOT NULL
        FROM crm_deals d
       CROSS JOIN LATERAL (SELECT 'idle:' || d.id || ':' || to_char(d.stage_changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') AS key) k
        LEFT JOIN crm_automation_runs x ON x.rule_id = r.id AND x.dedupe_key = k.key
       WHERE d.user_id = r.user_id AND d.status = 'open'
         AND d.stage_changed_at <= now() - days AND d.stage_changed_at >= since
         AND (NULLIF(cfg->>'pipeline_id', '') IS NULL OR d.pipeline_id = (cfg->>'pipeline_id')::uuid)
         AND (NULLIF(cfg->>'stage_id', '') IS NULL OR d.stage_id = (cfg->>'stage_id')::uuid)
         AND (x.id IS NULL OR (x.error = 'interrupted' AND x.created_at < now() - interval '2 minutes'))
       ORDER BY d.stage_changed_at LIMIT p_limit;

  ELSIF r.trigger = 'task_overdue' THEN
    RETURN QUERY
      SELECT t.deal_id, t.contact_id, t.id, k.key, x.id IS NOT NULL
        FROM crm_tasks t
       CROSS JOIN LATERAL (SELECT 'overdue:' || t.id || ':' || to_char(t.due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') AS key) k
        LEFT JOIN crm_automation_runs x ON x.rule_id = r.id AND x.dedupe_key = k.key
       WHERE t.user_id = r.user_id AND t.status = 'open'
         AND t.due_at < now() AND t.due_at >= now() - interval '3 days'
         AND (x.id IS NULL OR (x.error = 'interrupted' AND x.created_at < now() - interval '2 minutes'))
       ORDER BY t.due_at LIMIT p_limit;

  ELSIF r.trigger = 'customer_no_reply' AND cfg->>'scope' = 'message' THEN
    -- Our last message to each contact, with nothing after it, once until the customer writes again.
    RETURN QUERY
      WITH ours AS (
        SELECT DISTINCT ON (m.contact_id) m.id, m.contact_id, m.created_at
          FROM messages m
         WHERE m.user_id = r.user_id AND m.direction = 'outbound' AND m.campaign_id IS NULL AND m.contact_id IS NOT NULL
           AND m.created_at >= since AND m.created_at <= now() - days
           AND (COALESCE(m.meta->>'sent_by', '') <> '' OR (COALESCE(m.meta->>'automated', '') <> 'true'
                AND (COALESCE(m.meta->>'source', '') = '' OR m.meta->>'source' = ANY (p_sources))))
         ORDER BY m.contact_id, m.created_at DESC)
      SELECT NULL::uuid, o.contact_id, NULL::uuid, k.key, x.id IS NOT NULL
        FROM ours o
       CROSS JOIN LATERAL (SELECT 'noreply:msg:' || o.id AS key) k
        LEFT JOIN crm_automation_runs x ON x.rule_id = r.id AND x.dedupe_key = k.key
        LEFT JOIN LATERAL (SELECT i.created_at FROM messages i WHERE i.user_id = r.user_id AND i.contact_id = o.contact_id AND i.direction = 'inbound'
                            ORDER BY i.created_at DESC LIMIT 1) heard ON true
       WHERE (x.id IS NULL OR (x.error = 'interrupted' AND x.created_at < now() - interval '2 minutes'))
         AND (heard.created_at IS NULL OR heard.created_at <= o.created_at)
         AND NOT EXISTS (SELECT 1 FROM messages n
                          WHERE n.user_id = r.user_id AND n.contact_id = o.contact_id AND n.created_at > o.created_at
                            AND n.direction = 'outbound' AND n.campaign_id IS NULL
                            AND (COALESCE(n.meta->>'sent_by', '') <> '' OR (COALESCE(n.meta->>'automated', '') <> 'true'
                                 AND (COALESCE(n.meta->>'source', '') = '' OR n.meta->>'source' = ANY (p_sources)))))
         AND NOT EXISTS (SELECT 1 FROM crm_automation_runs y
                          WHERE y.rule_id = r.id AND y.contact_id = o.contact_id AND y.status IN ('success', 'partial')
                            AND (heard.created_at IS NULL OR y.created_at > heard.created_at))
       ORDER BY o.created_at LIMIT p_limit;

  ELSIF r.trigger = 'customer_no_reply' THEN
    RETURN QUERY
      SELECT q.deal_id, q.contact_id, NULL::uuid, k.key, x.id IS NOT NULL
        FROM quotes q
       CROSS JOIN LATERAL (SELECT 'noreply:quote:' || q.id AS key) k
        LEFT JOIN crm_automation_runs x ON x.rule_id = r.id AND x.dedupe_key = k.key
       WHERE q.user_id = r.user_id AND q.status IN ('sent', 'viewed') AND q.contact_id IS NOT NULL
         AND q.sent_at >= since AND q.sent_at <= now() - days
         AND (x.id IS NULL OR (x.error = 'interrupted' AND x.created_at < now() - interval '2 minutes'))
         AND NOT EXISTS (SELECT 1 FROM messages i WHERE i.user_id = r.user_id AND i.contact_id = q.contact_id
                           AND i.direction = 'inbound' AND i.created_at > q.sent_at)
       ORDER BY q.sent_at LIMIT p_limit;
  END IF;
END $$;

-- Open deals of the last three days that nobody ever had: they arrived while everyone was away or
-- off shift. A deal that somebody took from its owner by hand has an "owner_changed" entry.
CREATE OR REPLACE FUNCTION public.crm_deals_never_assigned(p_user uuid, p_limit integer DEFAULT 40)
RETURNS TABLE (deal_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT d.id FROM crm_deals d
   WHERE d.user_id = p_user AND d.status = 'open' AND d.owner_member_id IS NULL
     AND d.created_at > now() - interval '3 days'
     AND NOT EXISTS (SELECT 1 FROM crm_deal_activities a WHERE a.deal_id = d.id AND a.type = 'owner_changed')
   ORDER BY d.created_at LIMIT p_limit
$$;

-- ── Sequences ────────────────────────────────────────────────────────────────
-- Steps that are due. Accounts take turns.
CREATE OR REPLACE FUNCTION public.crm_sequence_due(p_limit integer DEFAULT 40, p_share integer DEFAULT 10)
RETURNS SETOF public.crm_sequence_enrollments
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT e.* FROM (
    SELECT s.id, s.next_run_at, row_number() OVER (PARTITION BY s.user_id ORDER BY s.next_run_at) AS turn
      FROM crm_sequence_enrollments s WHERE s.status = 'active' AND s.next_run_at <= now()) t
    JOIN crm_sequence_enrollments e ON e.id = t.id
   WHERE t.turn <= p_share
   ORDER BY t.turn, t.next_run_at
   LIMIT p_limit
$$;

-- Saves the steps of a sequence in one go (kept steps keep their id and their numbers). The people
-- inside go on after the last step they received; when that one was removed, with the first step
-- behind it that is still there.
CREATE OR REPLACE FUNCTION public.crm_sequence_save_steps(p_user uuid, p_sequence uuid, p_steps jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  before uuid[];
  kept   uuid[] := '{}';
  s      jsonb;
  sid    uuid;
  i      integer := 0;
BEGIN
  PERFORM 1 FROM crm_sequences WHERE id = p_sequence AND user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'sequence not found'; END IF;
  SELECT COALESCE(array_agg(id ORDER BY position, created_at), '{}') INTO before FROM crm_sequence_steps WHERE sequence_id = p_sequence;

  FOR s IN SELECT x FROM jsonb_array_elements(p_steps) AS x LOOP
    sid := NULLIF(s->>'id', '')::uuid;
    IF sid IS NOT NULL AND sid = ANY (before) AND NOT sid = ANY (kept) THEN
      UPDATE crm_sequence_steps SET position = i, delay_minutes = (s->>'delay_minutes')::integer, kind = s->>'kind', config = COALESCE(s->'config', '{}'::jsonb), updated_at = now()
       WHERE id = sid;
    ELSE
      INSERT INTO crm_sequence_steps (user_id, sequence_id, position, delay_minutes, kind, config)
      VALUES (p_user, p_sequence, i, (s->>'delay_minutes')::integer, s->>'kind', COALESCE(s->'config', '{}'::jsonb)) RETURNING id INTO sid;
    END IF;
    kept := kept || sid;
    i := i + 1;
  END LOOP;
  DELETE FROM crm_sequence_steps WHERE sequence_id = p_sequence AND NOT id = ANY (kept);

  UPDATE crm_sequence_enrollments e
     SET next_step = COALESCE(
           array_position(kept, e.last_step_id),
           (SELECT array_position(kept, b.id) - 1 FROM unnest(before) WITH ORDINALITY AS b(id, n)
             WHERE b.n > COALESCE(array_position(before, e.last_step_id), e.next_step) AND b.id = ANY (kept)
             ORDER BY b.n LIMIT 1),
           cardinality(kept)),
         updated_at = now()
   WHERE e.sequence_id = p_sequence AND e.status = 'active' AND (e.last_step_id IS NOT NULL OR e.next_step > 0);
END $$;

-- ── Tags ─────────────────────────────────────────────────────────────────────
-- Is a "tag added" rule waiting for one of these tags? (a tag no rule asks for is not queued)
CREATE OR REPLACE FUNCTION public.crm_automation_wants_tags(p_user uuid, p_tags text[])
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM crm_automation_rules r
     WHERE r.user_id = p_user AND r.is_active AND r.trigger = 'tag_added'
       AND (COALESCE(r.trigger_config->>'tag', '') = ''
            OR EXISTS (SELECT 1 FROM unnest(p_tags) t WHERE lower(t) = lower(r.trigger_config->>'tag'))))
$$;

CREATE OR REPLACE FUNCTION public.crm_automation_contact_event()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  added text[];
BEGIN
  BEGIN
    IF NEW.lifecycle_stage IS DISTINCT FROM OLD.lifecycle_stage AND crm_automation_listening(NEW.user_id, 'lifecycle_changed') THEN
      INSERT INTO crm_automation_events (user_id, kind, contact_id, data)
      VALUES (NEW.user_id, 'lifecycle_changed', NEW.id, jsonb_build_object('from', OLD.lifecycle_stage, 'to', NEW.lifecycle_stage));
    END IF;
    IF NEW.tags IS DISTINCT FROM OLD.tags THEN
      SELECT array_agg(t) INTO added FROM unnest(COALESCE(NEW.tags, '{}'::text[])) AS t
       WHERE NOT (t = ANY (COALESCE(OLD.tags, '{}'::text[])));
      IF added IS NOT NULL AND crm_automation_wants_tags(NEW.user_id, added) THEN
        INSERT INTO crm_automation_events (user_id, kind, contact_id, data)
        VALUES (NEW.user_id, 'tag_added', NEW.id, jsonb_build_object('tags', to_jsonb(added[1:20])));
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'crm_automation_contact_event: %', SQLERRM;
  END;
  RETURN NEW;
END $$;

-- New contacts that come with tags (a form, a registration page, the API). Not an import: rows with
-- the source "import", or more than 20 new contacts in one statement, never start messages. Neither
-- does a contact that is put back (created_at is old).
CREATE OR REPLACE FUNCTION public.crm_automation_new_contacts()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    IF (SELECT count(*) FROM (SELECT 1 FROM added LIMIT 21) x) <= 20 THEN
      INSERT INTO crm_automation_events (user_id, kind, contact_id, data)
      SELECT a.user_id, 'tag_added', a.id, jsonb_build_object('tags', to_jsonb(a.tags[1:20]))
        FROM added a
       WHERE cardinality(a.tags) > 0 AND a.source IS DISTINCT FROM 'import' AND a.created_at > now() - interval '10 minutes'
         AND crm_automation_wants_tags(a.user_id, a.tags);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'crm_automation_new_contacts: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_crm_automation_contact_insert ON public.contacts;
CREATE TRIGGER trg_crm_automation_contact_insert AFTER INSERT ON public.contacts
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.crm_automation_new_contacts();

-- ── No-reply alerts ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.crm_noreply_conversation_closed()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM crm_noreply_watch WHERE conversation_id = NEW.id;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_crm_noreply_conversation_closed ON public.conversation_assignments;
CREATE TRIGGER trg_crm_noreply_conversation_closed AFTER UPDATE OF status ON public.conversation_assignments
  FOR EACH ROW WHEN (NEW.status IN ('resolved', 'spam') AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.crm_noreply_conversation_closed();
DELETE FROM public.crm_noreply_watch w USING public.conversation_assignments c
 WHERE c.id = w.conversation_id AND c.status IN ('resolved', 'spam');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'crm_automation_claim_events(integer, integer)', 'crm_rule_due(uuid, text[], integer)', 'crm_deals_never_assigned(uuid, integer)',
    'crm_sequence_due(integer, integer)', 'crm_sequence_save_steps(uuid, uuid, jsonb)', 'crm_automation_wants_tags(uuid, text[])',
    'crm_automation_new_contacts()', 'crm_noreply_conversation_closed()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
