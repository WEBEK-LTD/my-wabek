-- The live database and the migrations had drifted apart: tables that already existed
-- were skipped by CREATE TABLE IF NOT EXISTS, and the end of 009 never ran. This file
-- brings both to the same state. Safe to run again.

-- 1. Where a contact came from. The live column was created with DEFAULT 'manual'. The
--    first source always wins (trigger contacts_keep_first_source), so every contact,
--    from WhatsApp, an import, a form or the API, was stored as "added by hand" and
--    filters, routing rules and reports by source could not work.
ALTER TABLE public.contacts ALTER COLUMN source DROP DEFAULT;

--    Contacts whose first message arrived while they were created came from WhatsApp.
--    The others keep what they have: their real source is not known.
DO $$
BEGIN
  ALTER TABLE public.contacts DISABLE TRIGGER contacts_keep_first_source;
  UPDATE public.contacts c SET source = 'whatsapp'
   WHERE c.source = 'manual' AND c.source_detail IS NULL
     AND EXISTS (
       SELECT 1 FROM public.messages m
        WHERE m.contact_id = c.id AND m.direction = 'inbound' AND m.channel = 'whatsapp'
          AND m.created_at BETWEEN c.created_at - interval '2 minutes' AND c.created_at + interval '5 minutes');
  ALTER TABLE public.contacts ENABLE TRIGGER contacts_keep_first_source;
END $$;

-- 2. Documents up to 50 MB, as lib/media-storage.ts accepts them. The live bucket stopped
--    at 16 MB: a customer's larger document was saved without its file.
DO $$
BEGIN
  UPDATE storage.buckets SET file_size_limit = 52428800 WHERE id = 'wa-media' AND file_size_limit < 52428800;
EXCEPTION WHEN undefined_table OR invalid_schema_name OR insufficient_privilege THEN
  RAISE NOTICE 'storage.buckets not available; set the size limit of the bucket wa-media to 50 MB by hand.';
END $$;

-- 3. One-time codes are looked up by user.
CREATE INDEX IF NOT EXISTS idx_otp_pending_user ON public.otp_pending (user_id);

-- 4. Columns that only the live database has. The code uses them, so a new installation
--    needs them too. Nothing changes where they exist.
ALTER TABLE public.messages           ADD COLUMN IF NOT EXISTS caption text,
                                      ADD COLUMN IF NOT EXISTS from_phone text,
                                      ADD COLUMN IF NOT EXISTS to_phone text;
ALTER TABLE public.contacts           ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE public.users              ADD COLUMN IF NOT EXISTS company text,
                                      ADD COLUMN IF NOT EXISTS locale text DEFAULT 'en';
ALTER TABLE public.whatsapp_instances ADD COLUMN IF NOT EXISTS webhook_verify_token text;
ALTER TABLE public.automation_flows   ADD COLUMN IF NOT EXISTS last_run_at timestamptz;

NOTIFY pgrst, 'reload schema';
