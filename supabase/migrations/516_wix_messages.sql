-- Wix:
--  * wix_notices: one line per message of a Wix event. It keeps a message from going
--    out twice, and keeps orders and bookings for some hours while the shop's
--    WhatsApp number is not connected. The phone and the text are only there while
--    the message waits.
--  * users.contact_email: accounts made by the Wix app sign in with a made-up address
--    (…@wix.waabek.com) that receives nothing; e-mails to them go here instead.
--  * Objects saved as text inside text by an old import become objects again.
--  * Messages of the last 90 days without a contact are linked to the one contact
--    with that number, so they show in the customer's chat.

CREATE TABLE IF NOT EXISTS public.wix_notices (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  dedupe_key  text NOT NULL,
  entity      text,
  event       text NOT NULL,
  status      text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'waiting', 'sent', 'failed')),
  to_phone    text,
  payload     jsonb,
  attempts    integer NOT NULL DEFAULT 0,
  next_try_at timestamptz,
  expires_at  timestamptz,
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_wix_notices_due ON public.wix_notices (next_try_at) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS idx_wix_notices_open ON public.wix_notices (user_id, status) WHERE status IN ('waiting', 'sending');
CREATE INDEX IF NOT EXISTS idx_wix_notices_done ON public.wix_notices (updated_at) WHERE status IN ('sent', 'failed');
ALTER TABLE public.wix_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wix_notices FROM anon, authenticated;
GRANT ALL ON public.wix_notices TO service_role;

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS contact_email text;

DO $$
DECLARE r record; v jsonb;
BEGIN
  FOR r IN SELECT key, value FROM public.system_settings
           WHERE jsonb_typeof(value) = 'string' AND (key LIKE 'wix\_templates\_%' OR key LIKE 'wix\_notify\_enabled\_%') LOOP
    BEGIN
      v := (r.value #>> '{}')::jsonb;
      IF jsonb_typeof(v) = 'object' THEN UPDATE public.system_settings SET value = v WHERE key = r.key; END IF;
    EXCEPTION WHEN others THEN NULL; -- not an object in text: left as it is
    END;
  END LOOP;
END $$;

WITH open AS (
  SELECT id, user_id, regexp_replace(to_phone, '^(\+|00)', '') AS phone FROM public.messages
  WHERE direction = 'outbound' AND contact_id IS NULL AND created_at > now() - interval '90 days'
    AND channel_account_id IS NULL AND to_phone ~ '^(\+|00)?[0-9]{7,15}$'
), one AS (
  SELECT c.user_id, regexp_replace(c.phone, '^(\+|00)', '') AS phone, min(c.id::text)::uuid AS contact_id
  FROM public.contacts c
  WHERE c.user_id IN (SELECT DISTINCT user_id FROM open)
  GROUP BY 1, 2 HAVING count(*) = 1
)
UPDATE public.messages m SET contact_id = one.contact_id
FROM open JOIN one ON one.user_id = open.user_id AND one.phone = open.phone
WHERE m.id = open.id;

NOTIFY pgrst, 'reload schema';
