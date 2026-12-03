-- 039: Admin email broadcasts (additive, idempotent — safe to re-run).
--
-- The platform admin sends announcements / offers / notices to the
-- platform's users from /admin/email-broadcasts. One row per broadcast; the
-- sending is resumable: each POST action=continue sends the next chunk of
-- recipients (ordered by users.id) and stores the progress here
-- (sent / failed counts and `cursor_id` = id of the last processed user).
--
--   subject  {"en": "...", "ar": "...", "fr": "...", "tr": "..."}  (filled languages only)
--   body     {"en": "...", "ar": "...", "button": {"url": "https://...", "label": {"en": "..."}}}
--   audience the audience filters (see lib/email-broadcasts.ts Audience)

CREATE TABLE IF NOT EXISTS public.email_broadcasts (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  subject      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  body         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  audience     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  status       text        NOT NULL DEFAULT 'draft'
               CHECK (status IN ('draft', 'sending', 'sent', 'failed', 'cancelled')),
  total        integer     NOT NULL DEFAULT 0,
  sent         integer     NOT NULL DEFAULT 0,
  failed       integer     NOT NULL DEFAULT 0,
  cursor_id    text,                          -- users.id of the last processed recipient
  locked_until timestamptz,                   -- a chunk is being sent until then (prevents double sends)
  created_by   uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  started_at   timestamptz,
  finished_at  timestamptz,
  error        text
);

ALTER TABLE public.email_broadcasts ADD COLUMN IF NOT EXISTS cursor_id text;
ALTER TABLE public.email_broadcasts ADD COLUMN IF NOT EXISTS locked_until timestamptz;

CREATE INDEX IF NOT EXISTS email_broadcasts_created_at_idx ON public.email_broadcasts (created_at DESC);

-- Users who clicked "unsubscribe" in a broadcast email (/api/email/unsubscribe).
-- Broadcasts always skip them; account / security emails are not affected.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS marketing_opt_out boolean NOT NULL DEFAULT false;

-- Same lockdown as 026/030/035/036: server-only table (the app uses the
-- service-role key; anon / authenticated get nothing through PostgREST).
ALTER TABLE public.email_broadcasts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.email_broadcasts FROM anon, authenticated;
GRANT ALL ON TABLE public.email_broadcasts TO service_role;
