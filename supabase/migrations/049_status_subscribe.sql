-- Status page subscriptions: double opt-in.
--
-- A new email subscriber is stored unconfirmed with a one-time token (only its
-- SHA-256 is kept) and receives a confirmation link; incident emails go to
-- confirmed subscribers only (lib/status-notify.ts). Rows that existed before
-- this migration keep receiving emails (confirmed_at = created_at).
-- Idempotent: safe to run more than once.

ALTER TABLE status_subscribers ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ;
ALTER TABLE status_subscribers ADD COLUMN IF NOT EXISTS confirm_token_hash TEXT;
ALTER TABLE status_subscribers ADD COLUMN IF NOT EXISTS confirm_sent_at TIMESTAMPTZ;
ALTER TABLE status_subscribers ADD COLUMN IF NOT EXISTS language TEXT;

-- Grandfather existing subscribers (run once: only rows without a pending token).
UPDATE status_subscribers
   SET confirmed_at = created_at
 WHERE confirmed_at IS NULL AND confirm_token_hash IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS status_subscribers_confirm_token_hash_key
  ON status_subscribers (confirm_token_hash) WHERE confirm_token_hash IS NOT NULL;

-- Subscribers are written by the API with the service role only.
DROP POLICY IF EXISTS "public_subscribe" ON status_subscribers;
