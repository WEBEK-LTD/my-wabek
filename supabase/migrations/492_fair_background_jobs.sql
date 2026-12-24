-- 492: background jobs give every account its turn, and sent e-mails keep working.
--
--  * email_mkt_campaigns.deleted_at: a campaign that was sent is hidden, not
--    deleted: the unsubscribe and tracked links of its e-mails need its rows.
--  * email_mkt_campaigns.last_run_at, retention_policies.last_tried_at,
--    warranties / maintenance_plans.reminder_tried_at: when the job last looked
--    at the row. It works on the one it left alone the longest.
--  * warranties / maintenance_plans.remind_on: the day the reminder is due, so
--    rows that are not due yet take no place in the queue.
--  * google_review_connections.last_success_at: everything since the last sync
--    that worked is read, also after days without access.
--  * reseller_campaigns.offline_since: a campaign waits for its number.
-- Safe to run again.

ALTER TABLE email_mkt_campaigns ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE email_mkt_campaigns ADD COLUMN IF NOT EXISTS last_run_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS email_mkt_campaigns_turn_idx ON email_mkt_campaigns(status, last_run_at NULLS FIRST)
  WHERE status IN ('sending', 'paused_limit');

ALTER TABLE retention_policies ADD COLUMN IF NOT EXISTS last_tried_at TIMESTAMPTZ;

ALTER TABLE warranties ADD COLUMN IF NOT EXISTS reminder_tried_at TIMESTAMPTZ;
ALTER TABLE warranties ADD COLUMN IF NOT EXISTS remind_on DATE GENERATED ALWAYS AS (expires_on - remind_days_before) STORED;
CREATE INDEX IF NOT EXISTS idx_warranties_remind_on ON warranties(remind_on)
  WHERE status = 'active' AND reminder_sent_at IS NULL AND remind_days_before > 0;

ALTER TABLE maintenance_plans ADD COLUMN IF NOT EXISTS reminder_tried_at TIMESTAMPTZ;
-- Empty once the reminder for the current date was sent.
ALTER TABLE maintenance_plans ADD COLUMN IF NOT EXISTS remind_on DATE GENERATED ALWAYS AS (
  CASE WHEN reminder_sent_for = next_due_on THEN NULL ELSE next_due_on - remind_days_before END) STORED;
CREATE INDEX IF NOT EXISTS idx_maintenance_remind_on ON maintenance_plans(remind_on) WHERE is_active AND remind_days_before > 0;

-- The last sync worked: that is the date. It failed: the newest review we have
-- is the last thing known to have arrived.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
                 AND table_name = 'google_review_connections' AND column_name = 'last_success_at') THEN
    ALTER TABLE google_review_connections ADD COLUMN last_success_at TIMESTAMPTZ;
    UPDATE google_review_connections c
       SET last_success_at = CASE WHEN c.last_sync_error IS NULL THEN c.last_synced_at ELSE
             (SELECT max(r.review_updated_at) FROM google_reviews r WHERE r.user_id = c.user_id AND r.location_name = c.location_name) END
     WHERE c.initial_sync_done;
  END IF;
END $$;

ALTER TABLE reseller_campaigns ADD COLUMN IF NOT EXISTS offline_since TIMESTAMPTZ;

NOTIFY pgrst, 'reload schema';
