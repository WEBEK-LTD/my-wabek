-- 456: Warranty and maintenance reminders keep their real result.
--
--   reminder_error      why the last try did not reach the customer
--   reminder_failed_at  first failed try for the current date
--   reminder_retry_at   next try; empty after a failure = no more tries
-- reminder_sent_at / reminder_sent_for are set only when the message was sent.
-- Additive, safe to run again.

ALTER TABLE warranties
  ADD COLUMN IF NOT EXISTS reminder_error TEXT,
  ADD COLUMN IF NOT EXISTS reminder_failed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reminder_retry_at TIMESTAMPTZ;

ALTER TABLE maintenance_plans
  ADD COLUMN IF NOT EXISTS reminder_error TEXT,
  ADD COLUMN IF NOT EXISTS reminder_failed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reminder_retry_at TIMESTAMPTZ;

NOTIFY pgrst, 'reload schema';
