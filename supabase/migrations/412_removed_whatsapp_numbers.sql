-- 412: deleting a WhatsApp number keeps the customer's messages, conversations,
-- campaigns, automations and group chats. Additive and idempotent.
--
-- Before, the foreign keys cascaded: deleting a number deleted all of them.
--
--   whatsapp_numbers_removed   what WABEK remembers of a deleted number
--   former_instance_id         the deleted number a row belonged to; its
--                              instance_id is then NULL
--   remove_whatsapp_number()   the only way to delete a number row
--   attach_removed_number()    gives everything back when the same account
--                              connects the same phone again
--   move_number_history()      moves the large tables in small steps, so a number
--                              with hundreds of thousands of messages is gone from
--                              the lists at once
--
-- messages.instance_id has no foreign key any more: the messages of a number are
-- moved after its row is gone. Until then they still carry its old id, so readers
-- of a removed number match former_instance_id OR instance_id.
--
-- Locks are short: no table is rewritten, and the new index on messages is
-- partial and starts empty (one read of the table).

CREATE TABLE IF NOT EXISTS public.whatsapp_numbers_removed (
  id               uuid        PRIMARY KEY,                -- its id in whatsapp_instances
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  phone_digits     text        NOT NULL DEFAULT '',        -- recognises the phone when it comes back
  phone_number     text,
  display_name     text,
  instance_type    text,
  phone_number_id  text,
  settings         jsonb       NOT NULL DEFAULT '{}'::jsonb, -- AI settings, given back on reconnect
  removed_by       uuid,
  removed_at       timestamptz NOT NULL DEFAULT now(),
  restored_to      uuid,                                   -- the number it came back as
  restored_at      timestamptz,
  history_moved_at timestamptz,                            -- NULL: move_number_history() is not finished
  session_open     boolean     NOT NULL DEFAULT false      -- QR numbers: the QR server still has to drop the session
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_numbers_removed_user ON public.whatsapp_numbers_removed (user_id, removed_at DESC);
CREATE INDEX IF NOT EXISTS idx_whatsapp_numbers_removed_restored ON public.whatsapp_numbers_removed (restored_to) WHERE restored_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_whatsapp_numbers_removed_todo ON public.whatsapp_numbers_removed (removed_at) WHERE history_moved_at IS NULL OR session_open;
ALTER TABLE public.whatsapp_numbers_removed ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.whatsapp_numbers_removed FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.whatsapp_numbers_removed TO service_role;

ALTER TABLE public.messages                 ADD COLUMN IF NOT EXISTS former_instance_id uuid;
ALTER TABLE public.conversation_assignments ADD COLUMN IF NOT EXISTS former_instance_id uuid;
ALTER TABLE public.campaigns                ADD COLUMN IF NOT EXISTS former_instance_id uuid;
ALTER TABLE public.automation_flows         ADD COLUMN IF NOT EXISTS former_instance_id uuid;
ALTER TABLE public.chatbot_flows            ADD COLUMN IF NOT EXISTS former_instance_id uuid;
ALTER TABLE public.campaigns                ALTER COLUMN instance_id DROP NOT NULL;
ALTER TABLE public.automation_flows         ALTER COLUMN instance_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS idx_messages_former_instance
  ON public.messages (former_instance_id) WHERE former_instance_id IS NOT NULL;

ALTER TABLE public.messages DROP CONSTRAINT IF EXISTS messages_whatsapp_instance_chk;
ALTER TABLE public.messages ADD CONSTRAINT messages_whatsapp_instance_chk
  CHECK (channel <> 'whatsapp' OR instance_id IS NOT NULL OR former_instance_id IS NOT NULL) NOT VALID;

DO $$
DECLARE
  fk record;
  t  text;
BEGIN
  -- History: the rows keep the id of the number they were made with.
  FOR fk IN
    SELECT c.conname, c.conrelid::regclass AS tbl
      FROM pg_constraint c
     WHERE c.contype = 'f' AND c.confrelid = 'public.whatsapp_instances'::regclass
       AND c.conrelid IN (SELECT to_regclass('public.' || x) FROM unnest(ARRAY[
             'messages', 'message_costs', 'message_send_failures',
             'wa_groups', 'wa_group_messages', 'wa_group_sends', 'wa_newsletters']) x)
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', fk.tbl, fk.conname);
  END LOOP;

  -- An empty number on a flow means "all numbers", and a campaign without a number
  -- cannot be sent: a plain DELETE of a number in use is refused.
  FOREACH t IN ARRAY ARRAY['campaigns', 'automation_flows', 'chatbot_flows'] LOOP
    FOR fk IN
      SELECT c.conname FROM pg_constraint c
       WHERE c.contype = 'f' AND c.confrelid = 'public.whatsapp_instances'::regclass
         AND c.conrelid = ('public.' || t)::regclass AND c.confdeltype <> 'a'
    LOOP
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', t, fk.conname);
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.contype = 'f' AND c.confrelid = 'public.whatsapp_instances'::regclass
                      AND c.conrelid = ('public.' || t)::regclass) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (instance_id) REFERENCES public.whatsapp_instances(id)', t, t || '_instance_id_fkey');
    END IF;
  END LOOP;
END $$;

-- Deletes one number of an account. Everything in one transaction: when it fails,
-- the number and all its data are as before. NULL = no such number.
CREATE OR REPLACE FUNCTION public.remove_whatsapp_number(p_owner uuid, p_instance uuid, p_by uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
SET statement_timeout = '25s'
AS $$
DECLARE
  num         whatsapp_instances%ROWTYPE;
  digits      text;
  n_paused    integer;
  n_campaigns integer;
  n_flows     integer;
  n_flows_on  integer;
  n_bots      integer;
  n_bots_on   integer;
  n_chats     integer;
BEGIN
  SELECT * INTO num FROM whatsapp_instances WHERE id = p_instance AND user_id = p_owner FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- A sender that is at work reads the status before its next message and saves
  -- its position itself, so only the status and the reason are written here.
  UPDATE campaigns
     SET status = 'paused', updated_at = now(),
         meta = COALESCE(meta, '{}'::jsonb) || '{"paused_reason": "number_removed", "queued_reason": null, "resume_at": null}'::jsonb
   WHERE instance_id = p_instance AND status IN ('scheduled', 'running');
  GET DIAGNOSTICS n_paused = ROW_COUNT;
  UPDATE campaigns SET former_instance_id = p_instance, instance_id = NULL WHERE instance_id = p_instance;
  GET DIAGNOSTICS n_campaigns = ROW_COUNT;

  SELECT count(*) INTO n_flows_on FROM automation_flows WHERE instance_id = p_instance AND is_active;
  UPDATE automation_flows SET former_instance_id = p_instance, instance_id = NULL, is_active = false, updated_at = now() WHERE instance_id = p_instance;
  GET DIAGNOSTICS n_flows = ROW_COUNT;
  SELECT count(*) INTO n_bots_on FROM chatbot_flows WHERE instance_id = p_instance AND is_active;
  UPDATE chatbot_flows SET former_instance_id = p_instance, instance_id = NULL, is_active = false, updated_at = now() WHERE instance_id = p_instance;
  GET DIAGNOSTICS n_bots = ROW_COUNT;

  UPDATE conversation_assignments SET former_instance_id = p_instance, instance_id = NULL WHERE instance_id = p_instance;
  GET DIAGNOSTICS n_chats = ROW_COUNT;
  -- Nobody can answer there any more: no "customer is waiting" alerts.
  DELETE FROM crm_noreply_watch WHERE user_id = p_owner AND instance_id = p_instance;

  UPDATE wa_group_sends SET status = 'cancelled', error = 'number_removed', finished_at = now(), updated_at = now()
   WHERE instance_id = p_instance AND status IN ('queued', 'sending');

  digits := regexp_replace(COALESCE(num.phone_number, ''), '\D', '', 'g');
  -- A QR code nobody scanned leaves nothing to remember.
  IF digits <> '' OR n_chats + n_campaigns + n_flows + n_bots > 0 THEN
    INSERT INTO whatsapp_numbers_removed (id, user_id, phone_digits, phone_number, display_name, instance_type, phone_number_id, settings, removed_by, session_open)
    VALUES (num.id, num.user_id, digits, num.phone_number, num.display_name, num.instance_type, num.phone_number_id,
            jsonb_strip_nulls(jsonb_build_object(
              'ai_settings',      (SELECT to_jsonb(x) - 'id' FROM ai_settings x      WHERE x.user_id = p_owner AND x.instance_id = p_instance),
              'ai_agent_configs', (SELECT to_jsonb(x) - 'id' FROM ai_agent_configs x WHERE x.user_id = p_owner AND x.instance_id = p_instance))),
            p_by, num.instance_type = 'wa_web');
  END IF;

  DELETE FROM whatsapp_instances WHERE id = p_instance;

  RETURN jsonb_build_object(
    'phone_number', num.phone_number, 'display_name', num.display_name, 'instance_type', num.instance_type,
    'campaigns_paused', n_paused, 'automations_off', n_flows_on, 'chatbots_off', n_bots_on, 'conversations', n_chats);
END;
$$;

-- Moves the large tables of a removed number, up to p_limit rows per call:
--   not connected again   messages get instance_id NULL, former_instance_id = p_id
--   connected again       every row gets the id the number has now
-- Returns the rows moved. history_moved_at is set when nothing is left.
CREATE OR REPLACE FUNCTION public.move_number_history(p_id uuid, p_limit integer DEFAULT 5000)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  rec    whatsapp_numbers_removed%ROWTYPE;
  target uuid;
  step   uuid;
  live   boolean;
  moved  integer := 0;
  n      integer;
  t      text;
BEGIN
  SELECT * INTO rec FROM whatsapp_numbers_removed WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;

  -- It may have been removed again after it came back: follow it to the end.
  target := p_id;
  LOOP
    SELECT restored_to INTO step FROM whatsapp_numbers_removed WHERE id = target;
    EXIT WHEN step IS NULL;
    target := step;
  END LOOP;
  live := EXISTS (SELECT 1 FROM whatsapp_instances WHERE id = target AND user_id = rec.user_id);
  IF NOT live AND NOT EXISTS (SELECT 1 FROM whatsapp_numbers_removed WHERE id = target) THEN target := p_id; END IF;

  -- Newest first: recent chats are complete first when the number comes back.
  WITH rest AS MATERIALIZED (
    SELECT id, created_at FROM messages WHERE user_id = rec.user_id AND instance_id = p_id AND wa_message_id IS NOT NULL
  ), batch AS (
    SELECT id FROM rest ORDER BY created_at DESC LIMIT p_limit
  )
  UPDATE messages m
     SET instance_id = CASE WHEN live THEN target END, former_instance_id = CASE WHEN live THEN NULL ELSE target END
    FROM batch b WHERE m.id = b.id;
  GET DIAGNOSTICS moved = ROW_COUNT;
  IF moved < p_limit AND rec.history_moved_at IS NULL THEN -- the few rows without a WhatsApp id: no index for them
    UPDATE messages m
       SET instance_id = CASE WHEN live THEN target END, former_instance_id = CASE WHEN live THEN NULL ELSE target END
      FROM (SELECT id FROM messages WHERE user_id = rec.user_id AND instance_id = p_id LIMIT p_limit - moved) b
     WHERE m.id = b.id;
    GET DIAGNOSTICS n = ROW_COUNT;
    moved := moved + n;
  END IF;

  IF target <> p_id THEN
    IF moved < p_limit THEN
      WITH rest AS MATERIALIZED (
        SELECT id, created_at FROM messages WHERE former_instance_id = p_id AND user_id = rec.user_id
      ), batch AS (
        SELECT id FROM rest ORDER BY created_at DESC LIMIT p_limit - moved
      )
      UPDATE messages m
         SET instance_id = CASE WHEN live THEN target END, former_instance_id = CASE WHEN live THEN NULL ELSE target END
        FROM batch b WHERE m.id = b.id;
      GET DIAGNOSTICS n = ROW_COUNT;
      moved := moved + n;
    END IF;
    FOREACH t IN ARRAY ARRAY['message_costs', 'message_send_failures', 'wa_group_messages'] LOOP
      EXIT WHEN moved >= p_limit;
      EXECUTE format('UPDATE public.%1$I SET instance_id = $1 WHERE id IN (SELECT id FROM public.%1$I WHERE user_id = $2 AND instance_id = $3 LIMIT $4)', t)
        USING target, rec.user_id, p_id, p_limit - moved;
      GET DIAGNOSTICS n = ROW_COUNT;
      moved := moved + n;
    END LOOP;
  END IF;

  IF moved < p_limit THEN
    UPDATE whatsapp_numbers_removed SET history_moved_at = now() WHERE id = p_id;
  END IF;
  RETURN moved;
END;
$$;

-- The account connected a phone it had removed before: everything that belonged to
-- the old row belongs to the new one. Campaigns stay paused, automations and AI
-- replies stay off until the owner turns them on. NULL = not a returning number.
CREATE OR REPLACE FUNCTION public.attach_removed_number(p_owner uuid, p_instance uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
SET statement_timeout = '25s'
AS $$
DECLARE
  num         whatsapp_instances%ROWTYPE;
  digits      text;
  old         whatsapp_numbers_removed%ROWTYPE;
  pair        record;
  ids         uuid[] := '{}';
  n           integer;
  n_chats     integer := 0;
  n_campaigns integer := 0;
  n_flows     integer := 0;
  n_ai        integer := 0;
  t           text;
  saved       jsonb;
  cols        text;
BEGIN
  SELECT * INTO num FROM whatsapp_instances WHERE id = p_instance AND user_id = p_owner FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  digits := regexp_replace(COALESCE(num.phone_number, ''), '\D', '', 'g');

  FOR old IN
    SELECT * FROM whatsapp_numbers_removed
     WHERE user_id = p_owner AND restored_to IS NULL AND id <> p_instance
       AND ((length(digits) >= 7 AND phone_digits = digits) OR phone_number_id = NULLIF(num.phone_number_id, ''))
     ORDER BY removed_at DESC
       FOR UPDATE
  LOOP
    ids := ids || old.id;

    -- A customer who already wrote to the new row has a chat there: one chat stays.
    FOR pair IN
      SELECT o.id AS old_id, c.id AS new_id
        FROM conversation_assignments o
        JOIN conversation_assignments c ON c.owner_id = p_owner AND c.contact_id = o.contact_id AND c.instance_id = p_instance
       WHERE o.owner_id = p_owner AND o.former_instance_id = old.id AND o.instance_id IS NULL
    LOOP
      UPDATE crm_tasks          SET conversation_id = pair.new_id WHERE conversation_id = pair.old_id;
      UPDATE crm_deals          SET conversation_id = pair.new_id WHERE conversation_id = pair.old_id;
      UPDATE crm_assignment_log SET conversation_id = pair.new_id WHERE conversation_id = pair.old_id;
      UPDATE helpdesk_tickets   SET conversation_id = pair.new_id WHERE conversation_id = pair.old_id;
      UPDATE helpdesk_surveys   SET conversation_id = pair.new_id WHERE conversation_id = pair.old_id;
      UPDATE conversation_assignments c
         SET last_message_at = GREATEST(c.last_message_at, o.last_message_at),
             last_read_at    = GREATEST(c.last_read_at, o.last_read_at),
             created_at      = LEAST(c.created_at, o.created_at),
             assigned_to     = COALESCE(c.assigned_to, o.assigned_to),
             tags            = ARRAY(SELECT DISTINCT x FROM unnest(COALESCE(c.tags, '{}') || COALESCE(o.tags, '{}')) x),
             notes           = NULLIF(concat_ws(E'\n', NULLIF(o.notes, ''), NULLIF(c.notes, '')), '')
        FROM conversation_assignments o
       WHERE c.id = pair.new_id AND o.id = pair.old_id;
      DELETE FROM conversation_assignments WHERE id = pair.old_id;
      n_chats := n_chats + 1;
    END LOOP;
    UPDATE conversation_assignments SET instance_id = p_instance, former_instance_id = NULL
     WHERE owner_id = p_owner AND former_instance_id = old.id AND instance_id IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT; n_chats := n_chats + n;

    UPDATE campaigns SET instance_id = p_instance, former_instance_id = NULL
     WHERE user_id = p_owner AND former_instance_id = old.id AND instance_id IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT; n_campaigns := n_campaigns + n;
    UPDATE automation_flows SET instance_id = p_instance, former_instance_id = NULL
     WHERE user_id = p_owner AND former_instance_id = old.id AND instance_id IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT; n_flows := n_flows + n;
    UPDATE chatbot_flows SET instance_id = p_instance, former_instance_id = NULL
     WHERE user_id = p_owner AND former_instance_id = old.id AND instance_id IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT; n_flows := n_flows + n;

    -- Groups and Channels already read again for the new row: the row with the history stays.
    FOR pair IN
      SELECT o.id AS old_id, g.id AS new_id FROM wa_groups o JOIN wa_groups g ON g.instance_id = p_instance AND g.jid = o.jid WHERE o.instance_id = old.id
    LOOP
      DELETE FROM wa_group_messages g USING wa_group_messages o WHERE g.group_id = pair.new_id AND o.group_id = pair.old_id AND g.wa_message_id = o.wa_message_id;
      UPDATE wa_group_messages SET group_id = pair.old_id WHERE group_id = pair.new_id;
      UPDATE wa_group_exports  SET group_id = pair.old_id WHERE group_id = pair.new_id;
      UPDATE wa_group_sends    SET group_ids = array_replace(group_ids, pair.new_id, pair.old_id) WHERE instance_id = p_instance AND pair.new_id = ANY (group_ids);
      UPDATE wa_groups o
         SET subject = COALESCE(g.subject, o.subject), description = COALESCE(g.description, o.description), size = g.size, is_admin = g.is_admin,
             announce = g.announce, synced_at = g.synced_at, left_at = g.left_at, unread = o.unread + g.unread, updated_at = now(),
             last_message_preview = CASE WHEN g.last_message_at > o.last_message_at OR o.last_message_at IS NULL THEN g.last_message_preview ELSE o.last_message_preview END,
             last_message_at = GREATEST(o.last_message_at, g.last_message_at)
        FROM wa_groups g WHERE o.id = pair.old_id AND g.id = pair.new_id;
      DELETE FROM wa_groups WHERE id = pair.new_id;
    END LOOP;
    UPDATE wa_groups SET instance_id = p_instance WHERE instance_id = old.id;
    FOR pair IN
      SELECT o.id AS old_id, c.id AS new_id FROM wa_newsletters o JOIN wa_newsletters c ON c.instance_id = p_instance AND c.jid = o.jid WHERE o.instance_id = old.id
    LOOP
      UPDATE wa_newsletter_posts SET newsletter_id = pair.old_id WHERE newsletter_id = pair.new_id;
      DELETE FROM wa_newsletters WHERE id = pair.new_id;
    END LOOP;
    UPDATE wa_newsletters SET instance_id = p_instance WHERE instance_id = old.id;
    UPDATE wa_group_sends SET instance_id = p_instance WHERE instance_id = old.id;

    -- AI settings of the old row, unless the new one already has its own.
    FOREACH t IN ARRAY ARRAY['ai_settings', 'ai_agent_configs'] LOOP
      saved := old.settings -> t;
      CONTINUE WHEN saved IS NULL;
      saved := saved || jsonb_build_object('instance_id', p_instance, CASE t WHEN 'ai_settings' THEN 'is_enabled' ELSE 'enabled' END, false);
      SELECT string_agg(quote_ident(a.attname), ', ') INTO cols
        FROM pg_attribute a WHERE a.attrelid = ('public.' || t)::regclass AND a.attnum > 0 AND NOT a.attisdropped AND saved ? a.attname;
      EXECUTE format('INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I, $1) ON CONFLICT (user_id, instance_id) DO NOTHING', t, cols) USING saved;
      GET DIAGNOSTICS n = ROW_COUNT; n_ai := n_ai + n;
    END LOOP;

    UPDATE whatsapp_numbers_removed SET restored_to = p_instance, restored_at = now(), history_moved_at = NULL WHERE id = old.id;
  END LOOP;

  IF ids = '{}' THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('removed_ids', to_jsonb(ids), 'conversations', n_chats, 'campaigns', n_campaigns, 'automations', n_flows, 'ai', n_ai > 0);
END;
$$;

REVOKE ALL ON FUNCTION public.remove_whatsapp_number(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.move_number_history(uuid, integer)       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.attach_removed_number(uuid, uuid)        FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_whatsapp_number(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.move_number_history(uuid, integer)       TO service_role;
GRANT EXECUTE ON FUNCTION public.attach_removed_number(uuid, uuid)        TO service_role;

-- Same as 250, plus: the conversation of a removed number counts its own messages only.
CREATE OR REPLACE FUNCTION public.inbox_unread_counts(p_owner uuid, p_instances uuid[] DEFAULT NULL)
RETURNS TABLE (conversation_id uuid, instance_id uuid, contact_id uuid, unread bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT ca.id, ca.instance_id, ca.contact_id, count(m.id)
  FROM public.conversation_assignments ca
  JOIN public.messages m
    ON m.user_id = ca.owner_id
   AND m.contact_id = ca.contact_id
   AND (CASE WHEN ca.instance_id IS NOT NULL THEN m.instance_id = ca.instance_id
             WHEN ca.former_instance_id IS NOT NULL THEN m.former_instance_id = ca.former_instance_id OR m.instance_id = ca.former_instance_id
             ELSE true END)
   AND (CASE WHEN ca.channel_account_id IS NULL THEN m.channel = 'whatsapp'
             ELSE m.channel_account_id = ca.channel_account_id END)
   AND m.direction = 'inbound'
   AND m.created_at > COALESCE(ca.last_read_at, '-infinity'::timestamptz)
  WHERE ca.owner_id = p_owner
    AND ca.status <> 'spam'
    AND (p_instances IS NULL OR ca.instance_id = ANY (p_instances))
  GROUP BY ca.id, ca.instance_id, ca.contact_id
$$;
REVOKE ALL ON FUNCTION public.inbox_unread_counts(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_unread_counts(uuid, uuid[]) TO service_role;

NOTIFY pgrst, 'reload schema';
