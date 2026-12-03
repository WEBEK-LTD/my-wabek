-- Reseller application status: pending | approved | rejected | revoked.
-- is_approved stays the source of truth for access (approved <=> is_approved);
-- approval_status only tells rejected applicants and revoked resellers apart
-- from new applications. The code derives it from is_approved/approved_at
-- until this migration is applied.
ALTER TABLE reseller_profiles ADD COLUMN IF NOT EXISTS approval_status TEXT;

UPDATE reseller_profiles
   SET approval_status = CASE WHEN is_approved THEN 'approved' ELSE 'pending' END
 WHERE approval_status IS NULL;

ALTER TABLE reseller_profiles ALTER COLUMN approval_status SET DEFAULT 'pending';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reseller_profiles_approval_status_check') THEN
    ALTER TABLE reseller_profiles
      ADD CONSTRAINT reseller_profiles_approval_status_check
      CHECK (approval_status IN ('pending', 'approved', 'rejected', 'revoked'));
  END IF;
END $$;

-- Gift codes: when an admin revoked an unused code (revoking also sets
-- expires_at = now(), so redemption is blocked even before this column exists).
ALTER TABLE gift_invites ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;
