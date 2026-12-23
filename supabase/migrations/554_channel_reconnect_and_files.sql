-- 554: Channels — connecting a removed account again, and files that arrive late.
-- Additive and idempotent.
--
-- 1. Removing an Instagram / Messenger / Telegram / SMS / email account deleted who its
--    customers are (channel_identities, ON DELETE CASCADE), so connecting the same account
--    again made every customer a second contact with a second conversation. The identities now
--    stay, and `channel_account_history` remembers the id the account had: connected again it
--    gets the same id, and channel_account_restore() puts its conversations and messages back.
-- 2. A customer's message is stored first and its files are fetched afterwards. What does not
--    arrive in time is kept in `channel_file_jobs` and fetched by POST /api/channels/files.

CREATE TABLE IF NOT EXISTS public.channel_account_history (
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  channel     text        NOT NULL,
  external_id text        NOT NULL,
  account_id  uuid        NOT NULL,
  removed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, channel, external_id)
);
ALTER TABLE public.channel_account_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.channel_account_history FROM anon, authenticated;
GRANT ALL ON public.channel_account_history TO service_role;

-- The identities outlive the account (they still go with the contact and with the user).
ALTER TABLE public.channel_identities DROP CONSTRAINT IF EXISTS channel_identities_channel_account_id_fkey;
-- Which removed account a conversation belonged to; channel_account_id stays empty until it is back.
ALTER TABLE public.conversation_assignments ADD COLUMN IF NOT EXISTS former_channel_account_id uuid;
CREATE INDEX IF NOT EXISTS idx_conv_former_channel_account ON public.conversation_assignments (former_channel_account_id) WHERE former_channel_account_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.channel_account_removed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Deleting the whole user account: nothing to remember.
  IF EXISTS (SELECT 1 FROM users WHERE id = OLD.user_id) THEN
    INSERT INTO channel_account_history (user_id, channel, external_id, account_id)
    VALUES (OLD.user_id, OLD.channel, OLD.external_id, OLD.id)
    ON CONFLICT (user_id, channel, external_id) DO UPDATE SET account_id = EXCLUDED.account_id, removed_at = now();
    UPDATE conversation_assignments SET former_channel_account_id = OLD.id WHERE channel_account_id = OLD.id;
  END IF;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.channel_account_removed() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS channel_account_removed ON public.channel_accounts;
CREATE TRIGGER channel_account_removed BEFORE DELETE ON public.channel_accounts FOR EACH ROW EXECUTE FUNCTION public.channel_account_removed();

-- The account p_account is connected again: its conversations and their messages belong to it again.
CREATE OR REPLACE FUNCTION public.channel_account_restore(p_account uuid) RETURNS integer
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE n integer;
BEGIN
  UPDATE conversation_assignments c SET channel_account_id = p_account, former_channel_account_id = NULL
  FROM channel_accounts a
  WHERE a.id = p_account AND c.former_channel_account_id = p_account AND c.owner_id = a.user_id AND c.channel_account_id IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE messages m SET channel_account_id = p_account
  FROM conversation_assignments c
  WHERE c.channel_account_id = p_account
    AND m.user_id = c.owner_id AND m.contact_id = c.contact_id AND m.channel = c.channel AND m.channel_account_id IS NULL
    -- Stored ids start with the account's. A message without one (not delivered) goes with its
    -- contact, unless that contact also wrote to another removed account of this channel.
    AND (m.wa_message_id LIKE p_account::text || ':%'
      OR (m.wa_message_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM conversation_assignments o
        WHERE o.owner_id = c.owner_id AND o.contact_id = c.contact_id AND o.channel = c.channel AND o.channel_account_id IS NULL)));
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.channel_account_restore(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.channel_account_restore(uuid) TO service_role;

CREATE TABLE IF NOT EXISTS public.channel_file_jobs (
  message_id         uuid        PRIMARY KEY REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  channel_account_id uuid        NOT NULL REFERENCES public.channel_accounts(id) ON DELETE CASCADE,
  -- [{ type, url | fileId, mime, filename }] still to fetch
  files              jsonb       NOT NULL,
  attempts           integer     NOT NULL DEFAULT 0,
  run_at             timestamptz NOT NULL DEFAULT now(),
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_channel_file_jobs_run ON public.channel_file_jobs (run_at);
CREATE INDEX IF NOT EXISTS idx_channel_file_jobs_user ON public.channel_file_jobs (user_id);
CREATE INDEX IF NOT EXISTS idx_channel_file_jobs_account ON public.channel_file_jobs (channel_account_id);
ALTER TABLE public.channel_file_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.channel_file_jobs FROM anon, authenticated;
GRANT ALL ON public.channel_file_jobs TO service_role;

NOTIFY pgrst, 'reload schema';
