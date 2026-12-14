-- 390: Message logs — indexes of the Email and Groups & Channels tabs.
-- Additive and idempotent. Run AFTER 388 / 389.
--
-- CREATE INDEX CONCURRENTLY builds without blocking writes, but it cannot run
-- inside a transaction block. Run this file on its own, outside a transaction
-- (psql -f, or the SQL editor with one statement at a time). If your migration
-- runner wraps each file in a transaction, run the statements below by hand.
--
-- The tabs filter by account and date range, newest first (keyset on
-- created_at, id). Already there: email_mkt_single_sends (user_id, created_at
-- DESC) from 332, email_mkt_campaigns (user_id, created_at DESC) from 251.

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_email_mkt_recipients_user_created
  ON public.email_mkt_recipients (user_id, created_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_wa_group_messages_user_out_created
  ON public.wa_group_messages (user_id, created_at DESC)
  WHERE direction = 'outbound';

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_wa_newsletter_posts_user_created
  ON public.wa_newsletter_posts (user_id, created_at DESC);
