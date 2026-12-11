-- 376: Message logs — indexes for Dashboard → Logs (and the mobile Logs screen).
-- Additive and idempotent.
--
-- The page filters outbound messages by account and date range (newest first),
-- often by meta->>'source' ('api' for the API tab) and by status. 001 only has
-- single-column indexes on user_id and created_at.
--
-- messages is a large table. CREATE INDEX takes a lock that blocks writes while
-- it builds. On production, run these two statements one by one with
-- CONCURRENTLY outside a transaction instead, e.g.:
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_user_out_created ON public.messages (user_id, created_at DESC) WHERE direction = 'outbound';
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_user_out_source_created ON public.messages (user_id, (meta->>'source'), created_at DESC) WHERE direction = 'outbound';

CREATE INDEX IF NOT EXISTS idx_messages_user_out_created
  ON public.messages (user_id, created_at DESC)
  WHERE direction = 'outbound';

CREATE INDEX IF NOT EXISTS idx_messages_user_out_source_created
  ON public.messages (user_id, (meta->>'source'), created_at DESC)
  WHERE direction = 'outbound';

-- webhook_deliveries already has (user_id, created_at DESC) from 032.
