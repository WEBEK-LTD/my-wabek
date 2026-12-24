-- 570: status page – incident e-mails that reach everybody once, and messages
-- written on a reseller's own site.
--
-- 1. An incident was e-mailed inside the admin's request, for a few seconds, to
--    50 people in one hidden copy: longer lists were cut off without a trace.
--    The columns below keep the position of the mailing on the incident, so a
--    job sends one e-mail per person and goes on where it stopped.
--      notify_change       what is being told: created | updated (NULL = never told)
--      notify_run          the mailing that is valid; a newer change replaces it
--      notify_after        last subscriber that was handled
--      notify_total/sent/failed, notify_started_at/finished_at, notify_lease
--    Incidents from before stay without a mailing: nobody is told about them.
-- 2. status_messages.owner_id: the account whose own domain the message was
--    written on. NULL = the platform's site.
--
-- Additive and idempotent.

ALTER TABLE public.status_incidents ADD COLUMN IF NOT EXISTS notify_change text;
ALTER TABLE public.status_incidents ADD COLUMN IF NOT EXISTS notify_run uuid;
ALTER TABLE public.status_incidents ADD COLUMN IF NOT EXISTS notify_after uuid;
ALTER TABLE public.status_incidents ADD COLUMN IF NOT EXISTS notify_total integer NOT NULL DEFAULT 0;
ALTER TABLE public.status_incidents ADD COLUMN IF NOT EXISTS notify_sent integer NOT NULL DEFAULT 0;
ALTER TABLE public.status_incidents ADD COLUMN IF NOT EXISTS notify_failed integer NOT NULL DEFAULT 0;
ALTER TABLE public.status_incidents ADD COLUMN IF NOT EXISTS notify_started_at timestamptz;
ALTER TABLE public.status_incidents ADD COLUMN IF NOT EXISTS notify_finished_at timestamptz;
ALTER TABLE public.status_incidents ADD COLUMN IF NOT EXISTS notify_lease timestamptz;

CREATE INDEX IF NOT EXISTS idx_status_incidents_date ON public.status_incidents (incident_date DESC, created_at DESC);

ALTER TABLE public.status_messages ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES public.users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_status_messages_owner ON public.status_messages (owner_id) WHERE owner_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
