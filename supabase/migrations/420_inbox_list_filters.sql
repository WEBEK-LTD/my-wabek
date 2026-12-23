-- 420: Inbox list filters in the database. Additive and idempotent: safe to run
-- more than once; no table is changed.
--
-- "AI", "Awaiting reply", "Unhappy" and "Hot leads" were applied by the page to the
-- conversations it had loaded (30 a page), so a match further down was never shown
-- and the count was wrong. The functions below take a conversation row; the API
-- filters by them like by a column (PostgREST computed fields).
--
--   inbox_in_thread()    which messages belong to a conversation: one rule for all
--   inbox_last_from()    who wrote its last message: customer | ai | us
--   inbox_unhappy()      the customer's mood is negative or angry
--   inbox_hot()          high buying intent
--
-- inbox_unread_counts() uses the same rule: a conversation whose channel account was
-- removed (channel_account_id NULL) counted the contact's WhatsApp messages.

-- A single expression without SET: PostgreSQL puts it into the calling query, so the
-- index on messages (user_id, contact_id, created_at) is used as before.
DO $do$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'messages' AND column_name = 'former_instance_id')
     AND EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'conversation_assignments' AND column_name = 'former_instance_id') THEN
    -- Removed WhatsApp numbers keep their id in former_instance_id (messages are moved after the number is gone).
    CREATE OR REPLACE FUNCTION public.inbox_in_thread(c public.conversation_assignments, m public.messages)
    RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
      SELECT m.user_id = c.owner_id AND m.contact_id = c.contact_id AND m.channel = c.channel
         AND CASE WHEN c.channel <> 'whatsapp' THEN m.channel_account_id IS NOT DISTINCT FROM c.channel_account_id
                  WHEN c.instance_id IS NOT NULL THEN m.instance_id = c.instance_id
                  WHEN c.former_instance_id IS NOT NULL THEN m.former_instance_id = c.former_instance_id OR m.instance_id = c.former_instance_id
                  ELSE true END
    $$;
  ELSE
    CREATE OR REPLACE FUNCTION public.inbox_in_thread(c public.conversation_assignments, m public.messages)
    RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
      SELECT m.user_id = c.owner_id AND m.contact_id = c.contact_id AND m.channel = c.channel
         AND CASE WHEN c.channel <> 'whatsapp' THEN m.channel_account_id IS NOT DISTINCT FROM c.channel_account_id
                  WHEN c.instance_id IS NOT NULL THEN m.instance_id = c.instance_id
                  ELSE true END
    $$;
  END IF;
END
$do$;

CREATE OR REPLACE FUNCTION public.inbox_last_from(c public.conversation_assignments)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT CASE WHEN m.direction = 'inbound' THEN 'customer'
              WHEN m.type = 'ai_reply' OR m.meta->>'source' = 'ai_assistant' THEN 'ai'
              ELSE 'us' END
    FROM messages m
   WHERE inbox_in_thread(c, m)
   ORDER BY m.created_at DESC
   LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.inbox_unhappy(c public.conversation_assignments)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM ai_conversation_insights i
                  WHERE i.user_id = c.owner_id AND i.contact_id = c.contact_id AND i.sentiment IN ('negative', 'angry'))
$$;

CREATE OR REPLACE FUNCTION public.inbox_hot(c public.conversation_assignments)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM ai_conversation_insights i
                  WHERE i.user_id = c.owner_id AND i.contact_id = c.contact_id AND i.intent = 'high')
$$;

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
    ON public.inbox_in_thread(ca, m)
   AND m.direction = 'inbound'
   AND m.created_at > COALESCE(ca.last_read_at, '-infinity'::timestamptz)
  WHERE ca.owner_id = p_owner
    AND ca.status <> 'spam'
    AND (p_instances IS NULL OR ca.instance_id = ANY (p_instances))
  GROUP BY ca.id, ca.instance_id, ca.contact_id
$$;

REVOKE ALL ON FUNCTION public.inbox_in_thread(public.conversation_assignments, public.messages) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inbox_last_from(public.conversation_assignments) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inbox_unhappy(public.conversation_assignments) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inbox_hot(public.conversation_assignments) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inbox_unread_counts(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_in_thread(public.conversation_assignments, public.messages) TO service_role;
GRANT EXECUTE ON FUNCTION public.inbox_last_from(public.conversation_assignments) TO service_role;
GRANT EXECUTE ON FUNCTION public.inbox_unhappy(public.conversation_assignments) TO service_role;
GRANT EXECUTE ON FUNCTION public.inbox_hot(public.conversation_assignments) TO service_role;
GRANT EXECUTE ON FUNCTION public.inbox_unread_counts(uuid, uuid[]) TO service_role;

NOTIFY pgrst, 'reload schema';
