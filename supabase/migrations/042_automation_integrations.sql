-- 042: Automation & integrations fixes (additive, idempotent — safe to re-run).
--
--  * bot_scheduled_jobs — bot steps that must run LATER than the inbound
--    webhook's few-second budget: the rest of an automation / chatbot flow
--    after a "delay" node, and AI replies that did not fit in the budget.
--    Run every minute by netlify/functions/bot-jobs-runner.mts →
--    POST /api/automation/run-jobs (lib/bot-jobs-runner.ts).
--  * users.api_key_hash / api_key_rotated_at — the account's default API key
--    is stored as a SHA-256 hash once it is rotated (Settings → API Keys →
--    Rotate). Keys that were never rotated keep working from the existing
--    plaintext users.api_key column until the owner rotates or disables them
--    (lookups check the hash first, then the legacy plaintext column).
--  * Cloud API phone_number_id may belong to ONE account only. Rows of the
--    SAME account may share a number (a reconnect inserts a new row; the
--    webhook picks the connected / newest one), so this is a trigger, not a
--    plain UNIQUE index (which would also reject those reconnects).
--
-- The application tolerates this migration not being applied yet:
-- delays then run inline (capped, as before), AI replies are not queued,
-- the default key rotates in plaintext, and duplicates are only refused by
-- the API check in /api/whatsapp/instances.

-- ── Scheduled bot steps ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.bot_scheduled_jobs (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instance_id   uuid        REFERENCES public.whatsapp_instances(id) ON DELETE CASCADE,
  kind          text        NOT NULL
                CHECK (kind IN ('automation_resume', 'chatbot_resume', 'ai_reply')),
  payload       jsonb       NOT NULL DEFAULT '{}'::jsonb,
  run_at        timestamptz NOT NULL,
  status        text        NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'running', 'done', 'failed')),
  attempts      integer     NOT NULL DEFAULT 0,
  locked_until  timestamptz,
  last_error    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_bot_jobs_due
  ON public.bot_scheduled_jobs (run_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_bot_jobs_running
  ON public.bot_scheduled_jobs (locked_until) WHERE status = 'running';
CREATE INDEX IF NOT EXISTS idx_bot_jobs_user
  ON public.bot_scheduled_jobs (user_id, created_at DESC);

-- Server-only table (same lockdown as 026/030/035/036/039).
ALTER TABLE public.bot_scheduled_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bot_scheduled_jobs FROM anon, authenticated;
GRANT ALL ON TABLE public.bot_scheduled_jobs TO service_role;

-- ── Default API key: hashed storage after rotation ─────────────────────────
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS api_key_hash       text;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS api_key_rotated_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS users_api_key_hash_uniq
  ON public.users (api_key_hash) WHERE api_key_hash IS NOT NULL;

-- ── One account per Cloud API phone_number_id ──────────────────────────────
-- Existing conflicts (run this to see them; each must be resolved by hand —
-- delete the row of the account that does not own the number):
--
--   SELECT phone_number_id,
--          count(DISTINCT user_id)                       AS accounts,
--          array_agg(id ORDER BY created_at)             AS instance_ids,
--          array_agg(user_id ORDER BY created_at)        AS user_ids,
--          array_agg(status ORDER BY created_at)         AS statuses
--     FROM public.whatsapp_instances
--    WHERE phone_number_id IS NOT NULL AND phone_number_id <> ''
--    GROUP BY phone_number_id
--   HAVING count(DISTINCT user_id) > 1;
--
-- While such a conflict exists the webhook ignores that number for both
-- accounts (it cannot tell whose message it is).

CREATE OR REPLACE FUNCTION public.whatsapp_instances_one_owner_per_number()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.phone_number_id IS NULL OR NEW.phone_number_id = '' THEN
    RETURN NEW;
  END IF;
  -- Serialise concurrent claims of the same number (two sign-ups at once).
  PERFORM pg_advisory_xact_lock(hashtext('wa_pnid:' || NEW.phone_number_id));
  IF EXISTS (
    SELECT 1 FROM public.whatsapp_instances w
     WHERE w.phone_number_id = NEW.phone_number_id
       AND w.user_id <> NEW.user_id
       AND w.id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'phone_number_id % is already connected to another account', NEW.phone_number_id
      USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  conflicts integer;
BEGIN
  SELECT count(*) INTO conflicts FROM (
    SELECT phone_number_id
      FROM public.whatsapp_instances
     WHERE phone_number_id IS NOT NULL AND phone_number_id <> ''
     GROUP BY phone_number_id
    HAVING count(DISTINCT user_id) > 1
  ) d;

  -- The trigger only checks rows being inserted / re-assigned, so it is safe
  -- to install even while old conflicts exist (they block new claims of that
  -- number until resolved).
  DROP TRIGGER IF EXISTS trg_whatsapp_instances_one_owner ON public.whatsapp_instances;
  CREATE TRIGGER trg_whatsapp_instances_one_owner
    BEFORE INSERT OR UPDATE OF phone_number_id, user_id ON public.whatsapp_instances
    FOR EACH ROW EXECUTE FUNCTION public.whatsapp_instances_one_owner_per_number();

  IF conflicts > 0 THEN
    RAISE NOTICE '042: % Cloud API phone_number_id value(s) are attached to more than one account — inbound messages for them are ignored until resolved. Run the SELECT in the comment above this block to list them.', conflicts;
  ELSE
    RAISE NOTICE '042: no phone_number_id is shared between accounts.';
  END IF;
END $$;
