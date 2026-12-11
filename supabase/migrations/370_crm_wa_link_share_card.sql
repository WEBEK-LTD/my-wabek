-- 370: Share card for tracked WhatsApp links (/w/<code>).
-- When the short link is pasted in WhatsApp, Facebook, Telegram, Slack… the
-- preview crawler gets an HTML page with these Open Graph values instead of
-- the wa.me redirect. All columns are optional: empty → defaults (business
-- name, "Chat with us on WhatsApp", the account logo or the WABEK mark).
-- Idempotent. The table already has RLS + service_role access (migration 120).

ALTER TABLE public.crm_wa_links ADD COLUMN IF NOT EXISTS share_title        text;
ALTER TABLE public.crm_wa_links ADD COLUMN IF NOT EXISTS share_description  text;
ALTER TABLE public.crm_wa_links ADD COLUMN IF NOT EXISTS share_image_url    text;
-- Pixel size of the uploaded image (og:image:width / og:image:height).
ALTER TABLE public.crm_wa_links ADD COLUMN IF NOT EXISTS share_image_width  integer;
ALTER TABLE public.crm_wa_links ADD COLUMN IF NOT EXISTS share_image_height integer;

DO $$ BEGIN
  ALTER TABLE public.crm_wa_links ADD CONSTRAINT crm_wa_links_share_title_len CHECK (share_title IS NULL OR char_length(share_title) <= 100);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.crm_wa_links ADD CONSTRAINT crm_wa_links_share_desc_len CHECK (share_description IS NULL OR char_length(share_description) <= 200);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.crm_wa_links ADD CONSTRAINT crm_wa_links_share_image_https CHECK (share_image_url IS NULL OR (share_image_url LIKE 'https://%' AND char_length(share_image_url) <= 1000));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.crm_wa_links ADD CONSTRAINT crm_wa_links_share_image_size CHECK (
    (share_image_width IS NULL OR share_image_width BETWEEN 1 AND 10000) AND (share_image_height IS NULL OR share_image_height BETWEEN 1 AND 10000));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
