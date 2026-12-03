-- 043: Settings / billing / reseller / white-label fixes (additive, idempotent — safe to re-run).
--
-- The app keeps working before this runs (every read/write below has a
-- fallback in code); running it enables the features that need the columns.
--
--  1. sub_accounts: one consistent shape. 006 created it with parent_id (no
--     owner_id), 009 with owner_id/name/email/status (no limits). The API uses
--     owner_id + is_active + max_* and keeps parent_id in sync.
--  2. users.avatar_url (OAuth profile picture; /api/auth/me selects it).
--  3. notifications.code / params: a translatable type + its values, so a
--     title is shown in the reader's language (old rows keep title/body).
--  4. white_label_settings.domain_verified: a custom domain is only served /
--     added to the hosting aliases after a DNS TXT proof of ownership.
--     Domains that already existed before this migration stay verified.
--  5. reseller_campaigns: resumable sending (recipients, cursor, counters, lock).
--  6. reseller_profiles: Stripe Connect OAuth tokens are not needed (the
--     platform acts on the connected account with its own key + Stripe-Account
--     header) — they are no longer stored, existing ones are erased.
--  7. subscriptions.stripe_account_id: which Stripe account (Connect) holds the
--     subscription, so billing actions go to the right account.

-- ── 1. sub_accounts ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.sub_accounts (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id           uuid        REFERENCES public.users(id) ON DELETE CASCADE,
  parent_id          uuid        REFERENCES public.users(id) ON DELETE CASCADE,
  user_id            uuid        REFERENCES public.users(id) ON DELETE CASCADE,
  max_contacts       integer     DEFAULT -1,
  max_instances      integer     DEFAULT 1,
  max_campaigns      integer     DEFAULT -1,
  max_messages_month integer     DEFAULT 1000,
  is_active          boolean     NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.sub_accounts ADD COLUMN IF NOT EXISTS owner_id  uuid REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE public.sub_accounts ADD COLUMN IF NOT EXISTS parent_id uuid REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE public.sub_accounts ADD COLUMN IF NOT EXISTS user_id   uuid REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE public.sub_accounts ADD COLUMN IF NOT EXISTS max_contacts       integer DEFAULT -1;
ALTER TABLE public.sub_accounts ADD COLUMN IF NOT EXISTS max_instances      integer DEFAULT 1;
ALTER TABLE public.sub_accounts ADD COLUMN IF NOT EXISTS max_campaigns      integer DEFAULT -1;
ALTER TABLE public.sub_accounts ADD COLUMN IF NOT EXISTS max_messages_month integer DEFAULT 1000;
ALTER TABLE public.sub_accounts ADD COLUMN IF NOT EXISTS is_active  boolean NOT NULL DEFAULT true;
ALTER TABLE public.sub_accounts ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- Backfill owner_id ↔ parent_id both ways; is_active from the 009 status column.
UPDATE public.sub_accounts SET owner_id  = parent_id WHERE owner_id  IS NULL AND parent_id IS NOT NULL;
UPDATE public.sub_accounts SET parent_id = owner_id  WHERE parent_id IS NULL AND owner_id  IS NOT NULL;

DO $$
BEGIN
  -- 006 shape: parent_id NOT NULL — the API writes both, but don't let an
  -- older writer that only sets owner_id fail.
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'sub_accounts' AND column_name = 'parent_id' AND is_nullable = 'NO') THEN
    ALTER TABLE public.sub_accounts ALTER COLUMN parent_id DROP NOT NULL;
  END IF;
  -- 009 shape: name / email NOT NULL — the user row holds them now.
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'sub_accounts' AND column_name = 'name' AND is_nullable = 'NO') THEN
    ALTER TABLE public.sub_accounts ALTER COLUMN name DROP NOT NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'sub_accounts' AND column_name = 'email' AND is_nullable = 'NO') THEN
    ALTER TABLE public.sub_accounts ALTER COLUMN email DROP NOT NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'sub_accounts' AND column_name = 'status') THEN
    EXECUTE 'UPDATE public.sub_accounts SET is_active = false WHERE status = ''suspended'' AND is_active = true';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS sub_accounts_owner_idx ON public.sub_accounts (owner_id);
-- A user is the sub-account of at most one owner (plan limits are looked up by user_id).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT user_id FROM public.sub_accounts WHERE user_id IS NOT NULL GROUP BY user_id HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS sub_accounts_user_id_key ON public.sub_accounts (user_id);
  ELSE
    RAISE NOTICE 'sub_accounts has duplicate user_id values — unique index not created';
    CREATE INDEX IF NOT EXISTS sub_accounts_user_idx ON public.sub_accounts (user_id);
  END IF;
END $$;

ALTER TABLE public.sub_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sub_accounts FROM anon, authenticated;
GRANT ALL ON TABLE public.sub_accounts TO service_role;

-- ── 2. users.avatar_url ──────────────────────────────────────────────────────
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS avatar_url text;

-- ── 3. notifications.code / params ───────────────────────────────────────────
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS code   text;
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS params jsonb;
CREATE INDEX IF NOT EXISTS notifications_user_created_idx ON public.notifications (user_id, created_at DESC);

-- ── 4. white_label_settings.domain_verified ──────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'white_label_settings' AND column_name = 'domain_verified') THEN
    -- Existing rows (domains configured before verification existed) keep working.
    ALTER TABLE public.white_label_settings ADD COLUMN domain_verified boolean NOT NULL DEFAULT true;
    ALTER TABLE public.white_label_settings ALTER COLUMN domain_verified SET DEFAULT false;
  END IF;
END $$;
ALTER TABLE public.white_label_settings ADD COLUMN IF NOT EXISTS domain_verified_at timestamptz;

-- ── 5. reseller_campaigns: resumable sending ─────────────────────────────────
ALTER TABLE public.reseller_campaigns ADD COLUMN IF NOT EXISTS target_user_ids jsonb;
ALTER TABLE public.reseller_campaigns ADD COLUMN IF NOT EXISTS cursor          integer NOT NULL DEFAULT 0;
ALTER TABLE public.reseller_campaigns ADD COLUMN IF NOT EXISTS failed_count    integer NOT NULL DEFAULT 0;
ALTER TABLE public.reseller_campaigns ADD COLUMN IF NOT EXISTS delay_seconds   integer NOT NULL DEFAULT 3;
ALTER TABLE public.reseller_campaigns ADD COLUMN IF NOT EXISTS locked_until    timestamptz;
ALTER TABLE public.reseller_campaigns ADD COLUMN IF NOT EXISTS started_at      timestamptz;
ALTER TABLE public.reseller_campaigns ADD COLUMN IF NOT EXISTS error           text;
CREATE INDEX IF NOT EXISTS reseller_campaigns_due_idx ON public.reseller_campaigns (status, scheduled_at);

-- ── 6. reseller_profiles: no stored Connect OAuth tokens ─────────────────────
-- (Until 045 this also erased own_stripe_secret_key / own_stripe_webhook_secret,
-- which were unused then. Since 045 resellers bill with their own, encrypted
-- Stripe keys, so a re-run of this file must not wipe them.)
DO $$
DECLARE col text;
BEGIN
  FOREACH col IN ARRAY ARRAY['stripe_connect_access_token', 'stripe_connect_refresh_token'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'reseller_profiles' AND column_name = col) THEN
      EXECUTE format('UPDATE public.reseller_profiles SET %I = NULL WHERE %I IS NOT NULL', col, col);
    END IF;
  END LOOP;
END $$;

-- ── 7. subscriptions.stripe_account_id ───────────────────────────────────────
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS stripe_account_id text;
