-- 164: File library per customer (roadmap #79). Uploaded files go to the
-- PRIVATE bucket crm-files (served through short-lived signed URLs by the
-- API); files received in chat are linked (their media already lives in
-- wa-media). Storage per account is limited by plans.max_file_storage_mb (166).

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('crm-files', 'crm-files', false, 26214400)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.contact_files (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id    uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
  mime_type     text NOT NULL DEFAULT 'application/octet-stream',
  size_bytes    bigint NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  category      text NOT NULL DEFAULT 'other' CHECK (category IN ('image', 'document', 'id', 'contract', 'invoice', 'other')),
  source        text NOT NULL DEFAULT 'upload' CHECK (source IN ('upload', 'chat', 'contract', 'api')),
  storage_path  text,          -- crm-files object (uploads, signed contracts)
  external_url  text,          -- chat media (wa-media public URL)
  message_id    uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  contract_id   uuid REFERENCES public.contracts(id) ON DELETE SET NULL,
  note          text,
  uploaded_by   uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (storage_path IS NOT NULL OR external_url IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_contact_files_contact ON public.contact_files (contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contact_files_user ON public.contact_files (user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS contact_files_message_key ON public.contact_files (message_id) WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contact_files_contract ON public.contact_files (contract_id);
CREATE INDEX IF NOT EXISTS idx_contact_files_uploaded_by ON public.contact_files (uploaded_by);

-- Bytes stored in crm-files by an account (chat media is not counted: it
-- already counts as messaging media).
CREATE OR REPLACE FUNCTION public.contact_files_usage(p_owner uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(SUM(size_bytes), 0)::bigint FROM public.contact_files
   WHERE user_id = p_owner AND storage_path IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public.contact_files_usage(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.contact_files_usage(uuid) TO service_role;

-- Per-account switch: save media received in chat to the contact's files.
ALTER TABLE public.helpdesk_settings ADD COLUMN IF NOT EXISTS files_save_chat_media boolean NOT NULL DEFAULT true;

ALTER TABLE public.contact_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.contact_files FROM anon, authenticated;
GRANT ALL ON TABLE public.contact_files TO service_role;
