-- 047: Team inbox — read markers, per-person inbox preference, note append,
-- link click country (additive, idempotent — safe to re-run).
--
-- The app keeps working before this runs:
--   - unread counts fall back to the old reading (inbound messages still
--     'delivered'), conversations show no per-conversation unread badge;
--   - the last selected inbox is remembered in the browser only (team
--     members) / in users.last_inbox_id (owners);
--   - internal notes are appended with a read-then-write instead of the
--     atomic function;
--   - link clicks are stored without a country.
--
--  1. conversation_assignments.last_read_at — when any agent last opened the
--     conversation (or replied to it). Unread = inbound messages of that
--     conversation created after it. Existing conversations start "read"
--     (now), so old 'delivered' rows no longer count forever.
--  2. inbox_unread_counts(owner, instance ids) — unread per conversation in
--     one round trip (sidebar badge, inbox chips, conversation list).
--  3. inbox_preferences — last selected inbox per signed-in PERSON (owner or
--     team member), instead of the owner's users.last_inbox_id for everyone.
--  4. inbox_append_note(conversation, owner, entry) — append an internal note
--     server-side (no lost notes when two agents write at once).
--  5. link_clicks.country — two-letter country of the click (from the CDN's
--     geo headers; the IP itself is never stored).
--  6. Index for the per-contact message queries (thread paging, last
--     message per conversation, unread counts).

-- ── 1. Read marker ───────────────────────────────────────────────────────────
ALTER TABLE public.conversation_assignments ADD COLUMN IF NOT EXISTS last_read_at timestamptz;

DO $$
BEGIN
  -- Only the first run backfills (the marker column is new then).
  IF NOT EXISTS (SELECT 1 FROM public.system_settings WHERE key = 'migration_047_read_backfill') THEN
    UPDATE public.conversation_assignments SET last_read_at = now() WHERE last_read_at IS NULL;
    INSERT INTO public.system_settings (key, value, updated_at)
      VALUES ('migration_047_read_backfill', '{"done": true}'::jsonb, now())
      ON CONFLICT (key) DO NOTHING;
  END IF;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  -- No system_settings table: backfill unconditionally (still idempotent in effect
  -- because rows read since then already have a marker).
  UPDATE public.conversation_assignments SET last_read_at = now() WHERE last_read_at IS NULL;
END $$;

-- ── 6. Index (before the function that relies on it) ─────────────────────────
CREATE INDEX IF NOT EXISTS idx_messages_user_contact_created
  ON public.messages (user_id, contact_id, created_at DESC);

-- ── 2. Unread per conversation ───────────────────────────────────────────────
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
   AND (ca.instance_id IS NULL OR m.instance_id = ca.instance_id)
   AND m.direction = 'inbound'
   AND m.created_at > COALESCE(ca.last_read_at, '-infinity'::timestamptz)
  WHERE ca.owner_id = p_owner
    AND ca.status <> 'spam'
    AND (p_instances IS NULL OR ca.instance_id = ANY (p_instances))
  GROUP BY ca.id, ca.instance_id, ca.contact_id
$$;

REVOKE ALL ON FUNCTION public.inbox_unread_counts(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_unread_counts(uuid, uuid[]) TO service_role;

-- ── 3. Last selected inbox per person ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.inbox_preferences (
  user_id       uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,  -- the person (owner or team member)
  last_inbox_id uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL, -- NULL = all inboxes
  updated_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.inbox_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.inbox_preferences FROM anon, authenticated;
GRANT ALL ON TABLE public.inbox_preferences TO service_role;

-- ── 4. Append an internal note ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.inbox_append_note(p_id uuid, p_owner uuid, p_entry text)
RETURNS SETOF public.conversation_assignments
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.conversation_assignments
     SET notes = right(COALESCE(NULLIF(notes, '') || E'\n', '') || left(p_entry, 2000), 20000),
         updated_at = now()
   WHERE id = p_id AND owner_id = p_owner
  RETURNING *
$$;

REVOKE ALL ON FUNCTION public.inbox_append_note(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_append_note(uuid, uuid, text) TO service_role;

-- ── 5. Link click country ────────────────────────────────────────────────────
ALTER TABLE public.link_clicks ADD COLUMN IF NOT EXISTS country text;
CREATE INDEX IF NOT EXISTS idx_link_clicks_link_clicked ON public.link_clicks (link_id, clicked_at DESC);
