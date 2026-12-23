-- 432: Journeys — a runner that serves every account, and entries that are never lost.
-- Additive and idempotent: safe to re-run.
--
-- The every-minute run asked for the 60 oldest due contacts of the whole
-- platform, paused journeys included, so one paused journey held up everybody.
-- The queries below return live journeys only, every account and journey in turn.
--
-- Entering a journey is one transaction (journey_enrol): the limits and re-entry
-- rules, the enrolment and the "seen" mark of a polled start step go together.

-- Where the start step stands: { key, conditions, baseline, backfill, left } (lib/journeys/entry.ts).
ALTER TABLE public.journeys ADD COLUMN IF NOT EXISTS trigger_state jsonb NOT NULL DEFAULT '{}'::jsonb;

-- "Tag added" with "Also enrol contacts who already have it", published a moment ago and not looked at yet.
UPDATE public.journeys SET trigger_state = '{"key": "", "backfill": true}'
 WHERE status IN ('active', 'paused') AND trigger_type = 'trigger.tag_added' AND trigger_config->>'include_existing' = 'true'
   AND NOT settings ? '_baseline_done' AND trigger_state = '{}';

-- Events that happened while the contact is in the journey: { <wait key>: { at (ms), text?, data? } }.
ALTER TABLE public.journey_enrolments ADD COLUMN IF NOT EXISTS events jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Goals are checked while a contact waits, so the runner has to know which versions have one.
ALTER TABLE public.journey_versions ADD COLUMN IF NOT EXISTS has_goal boolean
  GENERATED ALWAYS AS (COALESCE(graph->'nodes' @> '[{"type": "goal"}]'::jsonb, false)) STORED;

CREATE INDEX IF NOT EXISTS journey_enrolments_run_idx   ON public.journey_enrolments (journey_id, wait_until) WHERE status IN ('active', 'waiting');
CREATE INDEX IF NOT EXISTS journey_enrolments_sweep_idx ON public.journey_enrolments (journey_id, goal_checked_at NULLS FIRST) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS journey_enrolments_phone_idx ON public.journey_enrolments (journey_id, phone);
CREATE INDEX IF NOT EXISTS journey_enrolments_live_idx  ON public.journey_enrolments (user_id, phone) WHERE status IN ('active', 'waiting');

-- Contacts whose next step can run now. Accounts take turns, and so do the
-- journeys of an account; at most 50 contacts per journey and call.
CREATE OR REPLACE FUNCTION public.journey_due_enrolments(p_limit integer DEFAULT 200)
RETURNS TABLE (id uuid, user_id uuid, contact_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH due AS (
    SELECT d.id, j.user_id, d.contact_id, d.since, row_number() OVER (PARTITION BY j.id ORDER BY d.since) AS turn
      FROM journeys j
     CROSS JOIN LATERAL (
       (SELECT e.id, e.contact_id, e.wait_until AS since
          FROM journey_enrolments e
         WHERE e.journey_id = j.id AND e.status IN ('active', 'waiting') AND e.wait_until <= now()
           AND (e.locked_until IS NULL OR e.locked_until < now())
         ORDER BY e.wait_until LIMIT 50)
       UNION ALL
       -- A request started them and ended before the first step was done.
       (SELECT e.id, e.contact_id, e.updated_at
          FROM journey_enrolments e
         WHERE e.journey_id = j.id AND e.status = 'active' AND e.wait_until IS NULL AND e.updated_at < now() - interval '30 seconds'
           AND (e.locked_until IS NULL OR e.locked_until < now())
         ORDER BY e.updated_at LIMIT 50)
     ) d
     WHERE j.status = 'active'
  )
  SELECT t.id, t.user_id, t.contact_id
    FROM (SELECT due.*, row_number() OVER (PARTITION BY due.user_id ORDER BY due.turn, due.since) AS account_turn FROM due) t
   ORDER BY t.account_turn, t.since
   LIMIT p_limit
$$;

-- Waiting contacts worth a look before their time is up: the event they wait for
-- was noted, or the journey has a goal. Once a day also those whose order, deal or
-- tag can be looked up, should the note be missing. Least recently looked at first.
CREATE OR REPLACE FUNCTION public.journey_sweep_enrolments(p_limit integer DEFAULT 200)
RETURNS TABLE (id uuid, user_id uuid, contact_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH open AS (
    SELECT d.id, j.user_id, d.contact_id, d.goal_checked_at, row_number() OVER (PARTITION BY j.id ORDER BY d.goal_checked_at NULLS FIRST) AS turn
      FROM journeys j
     CROSS JOIN LATERAL (
       SELECT e.id, e.contact_id, e.goal_checked_at
         FROM journey_enrolments e
         JOIN journey_versions v ON v.journey_id = e.journey_id AND v.version = e.version
        WHERE e.journey_id = j.id AND e.status = 'waiting'
          AND (e.goal_checked_at IS NULL OR e.goal_checked_at < now() - interval '10 minutes')
          AND (e.wait_until IS NULL OR e.wait_until > now())
          AND (e.locked_until IS NULL OR e.locked_until < now())
          AND (v.has_goal OR e.events ? e.wait_event
               OR (e.goal_checked_at < now() - interval '1 day' AND (e.wait_event IN ('order_paid', 'deal_won') OR e.wait_event LIKE 'tag:%')))
        ORDER BY e.goal_checked_at NULLS FIRST LIMIT 50
     ) d
     WHERE j.status = 'active'
  )
  SELECT t.id, t.user_id, t.contact_id
    FROM (SELECT open.*, row_number() OVER (PARTITION BY open.user_id ORDER BY open.turn, open.goal_checked_at NULLS FIRST) AS account_turn FROM open) t
   ORDER BY t.account_turn, t.goal_checked_at NULLS FIRST
   LIMIT p_limit
$$;

-- Contacts of an account that a polled start step has not dealt with in the round
-- p_key, optionally only those with a tag (lower case) or whose custom field
-- matches a date pattern. No SET clause and not SECURITY DEFINER, so the planner
-- can inline it and use the segment filters PostgREST adds.
CREATE OR REPLACE FUNCTION public.journey_unseen_contacts(p_user uuid, p_journey uuid, p_key text, p_tag text DEFAULT NULL, p_field text DEFAULT NULL, p_date text DEFAULT NULL)
RETURNS SETOF public.contacts
LANGUAGE sql STABLE AS $$
  SELECT c.*
    FROM public.contacts c
   WHERE c.user_id = p_user
     AND (p_tag IS NULL OR EXISTS (SELECT 1 FROM unnest(c.tags) AS t WHERE lower(btrim(t)) = p_tag))
     AND (p_field IS NULL OR c.variables->>p_field ~ p_date)
     AND NOT EXISTS (SELECT 1 FROM public.journey_seen s WHERE s.journey_id = p_journey AND s.contact_id = c.id AND s.key = p_key)
$$;

-- Contacts by id, for the same filters (a page of ids is too long for a URL): who of
-- them no longer matches the segment has left it and may enter again.
CREATE OR REPLACE FUNCTION public.journey_contacts_by_id(p_user uuid, p_ids uuid[])
RETURNS SETOF public.contacts
LANGUAGE sql STABLE AS $$
  SELECT c.* FROM public.contacts c WHERE c.user_id = p_user AND c.id = ANY (p_ids)
$$;

-- What starts "order paid", "deal stage" and "tag added" journeys, one row per
-- journey and event, written by the triggers of migration 433. A row goes away once
-- it is dealt with; paid orders stay 30 days (ref), because the same store order
-- can come in through more than one table.
CREATE TABLE IF NOT EXISTS public.journey_entries (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  journey_id  uuid        NOT NULL REFERENCES public.journeys(id) ON DELETE CASCADE,
  contact_id  uuid        REFERENCES public.contacts(id) ON DELETE CASCADE,
  phone       text,       -- digits, for an order without a linked contact
  ref         text        NOT NULL,
  vars        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  result      text,       -- of an order: 'enrolled' or why not
  created_at  timestamptz NOT NULL DEFAULT now(),
  done_at     timestamptz,
  UNIQUE (journey_id, ref)
);
CREATE INDEX IF NOT EXISTS journey_entries_open_idx    ON public.journey_entries (journey_id, id) WHERE done_at IS NULL;
CREATE INDEX IF NOT EXISTS journey_entries_done_idx    ON public.journey_entries (done_at) WHERE done_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS journey_entries_contact_idx ON public.journey_entries (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS journey_entries_user_idx    ON public.journey_entries (user_id);

-- Entries to work on, with the same turns as above. p_skip: journeys that are full for now.
-- An order can come in a moment before its contact: the phone number is looked up for 5 minutes.
CREATE OR REPLACE FUNCTION public.journey_open_entries(p_limit integer DEFAULT 200, p_skip uuid[] DEFAULT '{}')
RETURNS TABLE (id bigint, journey_id uuid, user_id uuid, contact_id uuid, vars jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH open AS (
    SELECT d.*, row_number() OVER (PARTITION BY j.id ORDER BY d.id) AS turn
      FROM journeys j
     CROSS JOIN LATERAL (
       SELECT e.id, e.journey_id, e.user_id, e.vars, e.created_at,
              COALESCE(e.contact_id, (SELECT c.id FROM contacts c WHERE c.user_id = e.user_id AND c.phone IN (e.phone, '+' || e.phone) LIMIT 1)) AS contact_id
         FROM journey_entries e WHERE e.journey_id = j.id AND e.done_at IS NULL ORDER BY e.id LIMIT 100
     ) d
     WHERE j.status = 'active' AND j.id <> ALL (p_skip) AND (d.contact_id IS NOT NULL OR d.created_at < now() - interval '5 minutes')
  )
  SELECT t.id, t.journey_id, t.user_id, t.contact_id, t.vars
    FROM (SELECT open.*, row_number() OVER (PARTITION BY open.user_id ORDER BY open.turn, open.id) AS account_turn FROM open) t
   ORDER BY t.account_turn, t.id
   LIMIT p_limit
$$;

-- Puts contacts into a journey: one place for the rules, whoever asks.
--   p_rows   [{ contact_id, vars, entry? }]      entry: journey_entries.id
--   p_rules  { reentry, reentry_cooldown_days, max_enrolments, max_active, skip_opted_out, month_cap }
--   p_key    round of a polled start step: a contact who entered, or never will
--            because of a rule about the contact, is marked as seen
--   p_later  the runner takes the first step (else the caller does it now)
-- Results per row: 'enrolled', about the contact ('no_contact', 'opted_out',
-- 'reentry', 'cooldown'; for entries also 'done', 'late', 'left'), or about the
-- journey, to be tried again ('inactive', 'month_cap', 'max_enrolments', 'max_active').
CREATE OR REPLACE FUNCTION public.journey_enrol(
  p_journey uuid, p_version integer, p_node text, p_source text, p_rows jsonb, p_rules jsonb,
  p_key text DEFAULT NULL, p_later boolean DEFAULT false
) RETURNS TABLE (ord bigint, enrolment uuid, result text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  j          public.journeys%ROWTYPE;
  r          record;
  who        record;
  prev       record;
  q          public.journey_entries%ROWTYPE;
  reentry    text    := COALESCE(p_rules->>'reentry', 'after_finish');
  cooldown   integer := COALESCE((p_rules->>'reentry_cooldown_days')::integer, 0);
  month_cap  bigint  := COALESCE((p_rules->>'month_cap')::bigint, -1);
  max_total  bigint  := COALESCE((p_rules->>'max_enrolments')::bigint, 0);
  max_active bigint  := COALESCE((p_rules->>'max_active')::bigint, 0);
  in_month   bigint  := 0;
  in_total   bigint  := 0;
  in_active  bigint  := 0;
  entered    integer := 0;
BEGIN
  -- Everybody entering this journey goes one after the other, so the limits hold.
  SELECT * INTO j FROM journeys WHERE id = p_journey FOR NO KEY UPDATE;
  IF month_cap >= 0 THEN
    SELECT count(*) INTO in_month FROM journey_enrolments e WHERE e.user_id = j.user_id AND e.entered_at >= date_trunc('month', now(), 'UTC');
  END IF;
  IF max_total > 0 THEN SELECT count(*) INTO in_total FROM journey_enrolments e WHERE e.journey_id = p_journey; END IF;
  IF max_active > 0 THEN SELECT count(*) INTO in_active FROM journey_enrolments e WHERE e.journey_id = p_journey AND e.status IN ('active', 'waiting'); END IF;

  FOR r IN SELECT x.n, x.v FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS x(v, n) ORDER BY x.n LOOP
    ord := r.n; enrolment := NULL; result := NULL; q := NULL;
    -- FOUND: the contact row stays while this transaction points to it.
    SELECT c.id, c.opted_out, c.tags, CASE WHEN c.phone LIKE '%@%' THEN c.phone ELSE NULLIF(regexp_replace(c.phone, '\D', '', 'g'), '') END AS phone
      INTO who FROM contacts c WHERE c.id = (r.v->>'contact_id')::uuid AND c.user_id = j.user_id FOR KEY SHARE;

    IF j.id IS NULL OR j.status <> 'active' OR j.published_version <> p_version THEN result := 'inactive';
    ELSIF who.id IS NULL THEN result := 'no_contact';
    ELSIF who.opted_out AND COALESCE((p_rules->>'skip_opted_out')::boolean, true) THEN result := 'opted_out';
    END IF;

    IF r.v->>'entry' IS NOT NULL AND COALESCE(result, '') <> 'inactive' THEN
      SELECT * INTO q FROM journey_entries e WHERE e.id = (r.v->>'entry')::bigint AND e.journey_id = p_journey AND e.done_at IS NULL;
      IF q.id IS NULL THEN result := 'done';
      ELSIF result IS NOT NULL THEN NULL;
      ELSIF j.trigger_type = 'trigger.tag_added' AND NOT EXISTS (
        SELECT 1 FROM unnest(who.tags) AS t WHERE lower(btrim(t)) = lower(btrim(j.trigger_config->>'tag'))) THEN result := 'left';
      ELSIF j.trigger_type <> 'trigger.tag_added' AND q.created_at < now() - interval '48 hours' THEN result := 'late';
      -- Merging two contacts joins their tags: nobody tagged this person now.
      ELSIF j.trigger_type = 'trigger.tag_added' AND EXISTS (
        SELECT 1 FROM crm_merge_log m WHERE m.primary_contact_id = who.id AND m.created_at = q.created_at) THEN result := 'done';
      -- The same tag, order or deal already brought the contact in.
      ELSIF EXISTS (
        SELECT 1 FROM journey_enrolments e
         WHERE e.journey_id = p_journey AND e.contact_id = who.id AND e.entered_at >= q.created_at
           AND (j.trigger_type = 'trigger.tag_added' OR e.vars->'trigger'->>'order_id' = q.vars->>'order_id' OR e.vars->'trigger'->>'deal_id' = q.vars->>'deal_id')) THEN result := 'done';
      END IF;
    END IF;

    IF result IS NULL THEN
      SELECT e.status, e.entered_at INTO prev FROM journey_enrolments e
       WHERE e.journey_id = p_journey AND (e.contact_id = who.id OR e.phone = who.phone)
       ORDER BY e.entered_at DESC LIMIT 1;
      IF FOUND THEN
        IF reentry = 'never' OR (reentry = 'after_finish' AND prev.status IN ('active', 'waiting')) THEN result := 'reentry';
        ELSIF cooldown > 0 AND prev.entered_at > now() - make_interval(days => cooldown) THEN result := 'cooldown';
        END IF;
      END IF;
    END IF;

    IF result IS NULL THEN
      result := CASE
        WHEN month_cap >= 0 AND in_month + entered >= month_cap THEN 'month_cap'
        WHEN max_total > 0 AND in_total + entered >= max_total THEN 'max_enrolments'
        WHEN max_active > 0 AND in_active + entered >= max_active THEN 'max_active'
      END;
    END IF;

    IF result IS NULL THEN
      INSERT INTO journey_enrolments (user_id, journey_id, version, contact_id, phone, status, current_node, vars, trigger_source, wait_until)
      VALUES (j.user_id, j.id, p_version, who.id, who.phone, 'active', p_node, COALESCE(r.v->'vars', '{}'::jsonb), left(p_source, 40), CASE WHEN p_later THEN now() END)
      RETURNING id INTO enrolment;
      result := 'enrolled';
      entered := entered + 1;
    END IF;

    IF result NOT IN ('inactive', 'month_cap', 'max_enrolments', 'max_active') THEN
      IF p_key IS NOT NULL AND who.id IS NOT NULL THEN
        INSERT INTO journey_seen (journey_id, user_id, contact_id, key) VALUES (j.id, j.user_id, who.id, p_key) ON CONFLICT DO NOTHING;
      END IF;
      IF q.ref LIKE 'order:%' THEN UPDATE journey_entries e SET done_at = now(), result = journey_enrol.result WHERE e.id = q.id;
      ELSE DELETE FROM journey_entries e WHERE e.id = q.id;
      END IF;
    END IF;
    RETURN NEXT;
  END LOOP;

  IF entered > 0 THEN UPDATE journeys SET enrolled_total = enrolled_total + entered WHERE id = p_journey; END IF;
END $$;

-- A new round for the same segment or tag: whoever has been in the journey is not new to it.
CREATE OR REPLACE FUNCTION public.journey_mark_enrolled(p_journey uuid, p_key text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO journey_seen (journey_id, user_id, contact_id, key)
  SELECT DISTINCT e.journey_id, e.user_id, e.contact_id, p_key FROM journey_enrolments e WHERE e.journey_id = p_journey AND e.contact_id IS NOT NULL
  ON CONFLICT DO NOTHING
$$;

-- Step counters. Contacts of one journey now move side by side, so everybody locks
-- its rows in the same order (280 updated them in any order).
CREATE OR REPLACE FUNCTION public.journey_bump_stat(p_journey uuid, p_user uuid, p_version integer, p_nodes text[], p_field text, p_n integer DEFAULT 1)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO journey_node_stats AS s (journey_id, user_id, version, node_id, entered, converted, exited, failed)
  SELECT p_journey, p_user, p_version, x.node,
         CASE p_field WHEN 'entered' THEN p_n ELSE 0 END, CASE p_field WHEN 'converted' THEN p_n ELSE 0 END,
         CASE p_field WHEN 'exited' THEN p_n ELSE 0 END, CASE p_field WHEN 'failed' THEN p_n ELSE 0 END
    FROM (SELECT DISTINCT unnest(p_nodes) AS node) x
   ORDER BY x.node
  ON CONFLICT (journey_id, version, node_id) DO UPDATE
    SET entered = s.entered + EXCLUDED.entered, converted = s.converted + EXCLUDED.converted,
        exited = s.exited + EXCLUDED.exited, failed = s.failed + EXCLUDED.failed
$$;

CREATE OR REPLACE FUNCTION public.journey_bump_converted(p_journey uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE journeys SET converted_total = converted_total + 1 WHERE id = p_journey
$$;

-- ── Server (service role) only ───────────────────────────────────────────────
ALTER TABLE public.journey_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.journey_entries FROM anon, authenticated;
GRANT ALL ON TABLE public.journey_entries TO service_role;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'journey_due_enrolments(integer)', 'journey_sweep_enrolments(integer)', 'journey_open_entries(integer, uuid[])',
    'journey_unseen_contacts(uuid, uuid, text, text, text, text)', 'journey_contacts_by_id(uuid, uuid[])',
    'journey_mark_enrolled(uuid, text)', 'journey_bump_converted(uuid)',
    'journey_enrol(uuid, integer, text, text, jsonb, jsonb, text, boolean)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
