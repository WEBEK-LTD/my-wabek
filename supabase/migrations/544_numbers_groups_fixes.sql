-- WhatsApp numbers and groups
--   whatsapp_instances.link_refused   why a scanned phone was not linked
--   wa_group_bump                     unread counter of a group, in one statement
--   wa_group_sends_due / _claim       one group send of a number at a time
--   wa_group_send_step                result of one step of a send
--   wa_group_message_failed           a group message WhatsApp refused after taking it
-- Can run more than once. Apply before the deploy.

ALTER TABLE public.whatsapp_instances ADD COLUMN IF NOT EXISTS link_refused jsonb;
COMMENT ON COLUMN public.whatsapp_instances.link_refused IS
  '{code, name}: the phone that scanned the last code was not linked (already_connected, connected_elsewhere, plan_limit). Cleared by the next code.';

-- A message that arrived late does not replace a newer one in the list.
CREATE OR REPLACE FUNCTION public.wa_group_bump(p_group uuid, p_at timestamptz, p_preview text)
RETURNS void
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE wa_groups
     SET unread = COALESCE(unread, 0) + 1,
         last_message_preview = CASE WHEN last_message_at IS NULL OR p_at >= last_message_at THEN p_preview ELSE last_message_preview END,
         last_message_at = GREATEST(last_message_at, p_at),
         updated_at = now()
   WHERE id = p_group;
$$;

-- The oldest unfinished send of every number, when its next step is due.
CREATE OR REPLACE FUNCTION public.wa_group_sends_due(p_limit integer DEFAULT 10)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT f.id
    FROM (SELECT DISTINCT ON (instance_id) id, next_at
            FROM wa_group_sends
           WHERE status IN ('queued', 'sending')
           ORDER BY instance_id, created_at, id) f
   WHERE f.next_at <= now()
   ORDER BY f.next_at
   LIMIT p_limit;
$$;

-- Takes step p_index of a send for two minutes. false: another runner has it,
-- an older send of the same number is not finished, or one finished a moment ago.
CREATE OR REPLACE FUNCTION public.wa_group_send_claim(p_job uuid, p_index integer)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  job wa_group_sends%ROWTYPE;
BEGIN
  SELECT * INTO job FROM wa_group_sends WHERE id = p_job;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('wa_group_sends:' || job.instance_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM wa_group_sends o
     WHERE o.instance_id = job.instance_id AND o.id <> job.id
       AND ((o.status IN ('queued', 'sending') AND (o.created_at, o.id) < (job.created_at, job.id))
         OR (o.next_index > 0 AND o.finished_at > now() - interval '8 seconds'))
  ) THEN RETURN false; END IF;
  UPDATE wa_group_sends
     SET status = 'sending', error = NULL, next_at = now() + interval '2 minutes', updated_at = now()
   WHERE id = p_job AND next_index = p_index AND status IN ('queued', 'sending') AND next_at <= now();
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.wa_group_send_step(p_job uuid, p_index integer, p_group uuid, p_ok boolean, p_error text, p_next_at timestamptz)
RETURNS text
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE wa_group_sends s
     SET results = s.results || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('group_id', p_group, 'ok', p_ok, 'error', p_error, 'at', now()))),
         next_index = p_index + 1,
         sent_count = s.sent_count + CASE WHEN p_ok THEN 1 ELSE 0 END,
         failed_count = s.failed_count + CASE WHEN p_ok THEN 0 ELSE 1 END,
         next_at = p_next_at,
         updated_at = now(),
         finished_at = CASE WHEN p_index + 1 >= cardinality(s.group_ids) THEN now() ELSE s.finished_at END,
         status = CASE
           WHEN s.status NOT IN ('queued', 'sending') OR p_index + 1 < cardinality(s.group_ids) THEN s.status
           WHEN p_ok OR s.sent_count > 0 THEN 'done'
           ELSE 'failed' END
   WHERE s.id = p_job AND s.next_index = p_index
  RETURNING s.status;
$$;

-- false: this number sent no such message to a group.
CREATE OR REPLACE FUNCTION public.wa_group_message_failed(p_instance uuid, p_message_id text)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  msg record;
BEGIN
  UPDATE wa_group_messages
     SET status = 'failed', error_code = 'rejected', error = 'WhatsApp did not deliver this message to the group.'
   WHERE instance_id = p_instance AND wa_message_id = p_message_id AND direction = 'outbound' AND status IN ('pending', 'sent')
  RETURNING send_id, group_id INTO msg;
  IF NOT FOUND THEN RETURN false; END IF;
  IF msg.send_id IS NOT NULL THEN
    UPDATE wa_group_sends s
       SET sent_count = s.sent_count - 1, failed_count = s.failed_count + 1, updated_at = now(),
           status = CASE WHEN s.status = 'done' AND s.sent_count = 1 THEN 'failed' ELSE s.status END,
           results = (SELECT COALESCE(jsonb_agg(CASE WHEN e.v ->> 'group_id' = msg.group_id::text THEN e.v || '{"ok": false, "error": "rejected"}'::jsonb ELSE e.v END ORDER BY e.n), '[]'::jsonb)
                        FROM jsonb_array_elements(s.results) WITH ORDINALITY AS e(v, n))
     WHERE s.id = msg.send_id AND s.sent_count > 0;
  END IF;
  RETURN true;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_wa_group_messages_instance_wa_id ON public.wa_group_messages (instance_id, wa_message_id) WHERE wa_message_id IS NOT NULL;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.wa_group_bump(uuid, timestamptz, text)', 'public.wa_group_sends_due(integer)', 'public.wa_group_send_claim(uuid, integer)',
    'public.wa_group_send_step(uuid, integer, uuid, boolean, text, timestamptz)', 'public.wa_group_message_failed(uuid, text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
