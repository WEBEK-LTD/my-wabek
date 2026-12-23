-- 416: Live inbox: messages that arrived late or were edited. Additive and idempotent.
--
-- A message that waited on the way (the QR server or WhatsApp was away) is
-- stored with the time it was written, and an edited message keeps its time.
-- The open chat asks every few seconds for rows with a new created_at
-- (GET /api/inbox/updates) and would miss both, so these rows carry
-- meta.updated_at. Only they are in this index: it stays small, and other
-- inserts do not touch it.
--
-- messages is a large table. CREATE INDEX takes a lock that blocks writes while
-- it builds. On production, run this statement with CONCURRENTLY outside a
-- transaction instead:
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_user_updated ON public.messages (user_id, (meta->>'updated_at')) WHERE (meta->>'updated_at') IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_messages_user_updated
  ON public.messages (user_id, (meta->>'updated_at'))
  WHERE (meta->>'updated_at') IS NOT NULL;

NOTIFY pgrst, 'reload schema';
