-- 385: Admin "Log in as user" (support access).
--
-- A platform admin can open a customer's dashboard for a limited time
-- (60 minutes, extendable up to 4 hours) with a required reason. Each support
-- session is one row here and one auth_sessions row (method 'support', listed
-- in the customer's Settings → Security as "Support access by WABEK").
-- Audit events written during a support session carry impersonated_by.
--
-- Additive and idempotent. Server-only like 240 (RLS on, no anon /
-- authenticated grants; the app uses the service role). The application
-- tolerates this migration not being applied: support access is then refused
-- with "being set up" (it needs the auth_sessions row to be revocable).

CREATE TABLE IF NOT EXISTS public.impersonation_sessions (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id           uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  admin_email        text        NOT NULL,
  account_id         uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE, -- the account owner opened
  requested_user_id  uuid        REFERENCES public.users(id) ON DELETE SET NULL,          -- the user picked (a team member → their owner)
  reason             text        NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 300),
  ticket_id          uuid,
  session_id         uuid        REFERENCES public.auth_sessions(id) ON DELETE SET NULL,
  started_at         timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL,
  extended_count     integer     NOT NULL DEFAULT 0,
  ended_at           timestamptz,
  end_reason         text        CHECK (end_reason IS NULL OR end_reason IN ('stopped', 'expired', 'signed_out', 'revoked')),
  notified           boolean     NOT NULL DEFAULT false,
  ip_address         text,
  user_agent         text
);
CREATE INDEX IF NOT EXISTS idx_impersonation_sessions_started ON public.impersonation_sessions (started_at DESC);
CREATE INDEX IF NOT EXISTS idx_impersonation_sessions_admin ON public.impersonation_sessions (admin_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_impersonation_sessions_account ON public.impersonation_sessions (account_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_impersonation_sessions_session ON public.impersonation_sessions (session_id) WHERE session_id IS NOT NULL;

-- Audit events written while an admin acts inside the account.
ALTER TABLE public.audit_events ADD COLUMN IF NOT EXISTS impersonated_by uuid REFERENCES public.users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_audit_events_impersonated ON public.audit_events (impersonated_by) WHERE impersonated_by IS NOT NULL;

ALTER TABLE public.impersonation_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.impersonation_sessions FROM anon, authenticated;
GRANT ALL ON TABLE public.impersonation_sessions TO service_role;

-- Platform setting (Admin → Settings → Security): tell the account owner
-- (in-app + email) when support opens their account. Default ON; the audit
-- entry is written either way.
INSERT INTO public.system_settings (key, value)
SELECT 'impersonation_notify_user', 'true'
WHERE NOT EXISTS (SELECT 1 FROM public.system_settings WHERE key = 'impersonation_notify_user');
