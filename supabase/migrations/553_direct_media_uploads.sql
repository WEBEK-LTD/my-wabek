-- 553: Files for chats are sent straight to storage. Additive and idempotent.
--
-- The site's host refuses request bodies over about 6 MB, so files up to the
-- documented 16 / 50 MB never arrived. The browser now puts the file into this
-- private bucket with a one-time URL; the server checks it and moves it to wa-media
-- (lib/media-storage.ts). Nothing unchecked is public. The app also creates the
-- bucket on the first upload when it is missing.
DO $do$
BEGIN
  INSERT INTO storage.buckets (id, name, public, file_size_limit)
  VALUES ('wa-incoming', 'wa-incoming', false, 52428800)
  ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 52428800;
EXCEPTION WHEN undefined_table OR invalid_schema_name OR insufficient_privilege THEN
  RAISE NOTICE 'storage.buckets not available; the app creates the bucket wa-incoming on the first upload.';
END
$do$;
