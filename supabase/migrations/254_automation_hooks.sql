-- 254: Zapier / Make REST hooks + Google Sheets sync (#103). Additive, idempotent.
--
--   zapier_hooks (existing outgoing-webhook subscriptions, lib/outgoing-webhooks.ts)
--     + source       'manual' (Integrations page) | 'zapier' | 'make' | 'rest_hook' (other REST-hook clients)
--     + api_key_id   the API key that subscribed it (REST hooks); hooks of a deleted key stay until unsubscribed
--   google_sheets_connections  one Google account (OAuth refresh token) and/or one service account per owner;
--                              secrets sealed with lib/secret-box (never readable by clients)
--   sheets_sync_jobs           scheduled export of contacts / deals / orders to a spreadsheet tab
--
-- Server-only tables (RLS on, no anon/authenticated grants), like migration 110.

ALTER TABLE public.zapier_hooks ADD COLUMN IF NOT EXISTS source     text NOT NULL DEFAULT 'manual';
ALTER TABLE public.zapier_hooks ADD COLUMN IF NOT EXISTS api_key_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zapier_hooks_source_chk') THEN
    ALTER TABLE public.zapier_hooks ADD CONSTRAINT zapier_hooks_source_chk
      CHECK (source IN ('manual', 'zapier', 'make', 'rest_hook'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zapier_hooks_api_key_fk') THEN
    ALTER TABLE public.zapier_hooks ADD CONSTRAINT zapier_hooks_api_key_fk
      FOREIGN KEY (api_key_id) REFERENCES public.api_keys(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_zapier_hooks_api_key ON public.zapier_hooks (api_key_id) WHERE api_key_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_zapier_hooks_user_source ON public.zapier_hooks (user_id, source);

CREATE TABLE IF NOT EXISTS public.google_sheets_connections (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind         text        NOT NULL CHECK (kind IN ('oauth', 'service_account')),
  -- Google account email (OAuth) or the service account's client_email
  email        text,
  -- Sealed: refresh token (oauth) or the service account private key + metadata (service_account)
  credentials  text        NOT NULL,
  connected_by uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_gsheets_conn_user ON public.google_sheets_connections (user_id);
CREATE INDEX IF NOT EXISTS idx_gsheets_conn_connected_by ON public.google_sheets_connections (connected_by) WHERE connected_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.sheets_sync_jobs (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  connection_id   uuid        NOT NULL REFERENCES public.google_sheets_connections(id) ON DELETE CASCADE,
  name            text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  dataset         text        NOT NULL CHECK (dataset IN ('contacts', 'deals', 'orders')),
  spreadsheet_id  text        NOT NULL CHECK (spreadsheet_id ~ '^[A-Za-z0-9_-]{20,128}$'),
  sheet_name      text        NOT NULL CHECK (char_length(sheet_name) BETWEEN 1 AND 100),
  schedule        text        NOT NULL DEFAULT 'daily' CHECK (schedule IN ('hourly', 'daily')),
  is_active       boolean     NOT NULL DEFAULT true,
  last_run_at     timestamptz,
  next_run_at     timestamptz,
  last_status     text        CHECK (last_status IS NULL OR last_status IN ('ok', 'error', 'running')),
  last_error      text,
  last_rows       integer,
  created_by      uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sheets_jobs_user ON public.sheets_sync_jobs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sheets_jobs_connection ON public.sheets_sync_jobs (connection_id);
CREATE INDEX IF NOT EXISTS idx_sheets_jobs_created_by ON public.sheets_sync_jobs (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sheets_jobs_due ON public.sheets_sync_jobs (next_run_at) WHERE is_active = true;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['google_sheets_connections', 'sheets_sync_jobs']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
