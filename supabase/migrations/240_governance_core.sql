-- 240: Governance — record access, audit trail, consent & privacy requests,
-- login security (sessions, IP allow-list, 2FA enforcement, SSO), backups,
-- recycle bin, retention policies and agency workspaces
-- (roadmap #99 #100 #101 #102 #105). Additive and idempotent: safe to re-run.
--
-- Every row belongs to the account owner (user_id = owner id), except
-- auth_sessions (one row per signed-in person) and workspace_links (agency
-- owner ↔ client owner). All tables are server-only (RLS on, no
-- anon/authenticated grants) like 026/030/170: the app reads and writes them
-- with the service role behind requireMemberAccess / requireAuth.
--
-- Every setting defaults to OFF. With this migration applied and nothing
-- configured, sign-in, sessions, API keys, mobile tokens, team members and
-- sub-accounts behave exactly as before. The application also tolerates this
-- migration not being applied yet (governance pages show "being set up").

-- ── Account governance settings (one row per account) ───────────────────────
CREATE TABLE IF NOT EXISTS public.governance_settings (
  user_id                uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  -- #99 record access
  record_scopes_enabled  boolean     NOT NULL DEFAULT false,
  default_scope_agent    text        NOT NULL DEFAULT 'all' CHECK (default_scope_agent IN ('all', 'team', 'own')),
  default_scope_viewer   text        NOT NULL DEFAULT 'all' CHECK (default_scope_viewer IN ('all', 'team', 'own')),
  -- #101 login security
  enforce_2fa_members    boolean     NOT NULL DEFAULT false,
  ip_allowlist_enabled   boolean     NOT NULL DEFAULT false,
  ip_allowlist           text[]      NOT NULL DEFAULT '{}',
  ip_allowlist_api       boolean     NOT NULL DEFAULT false,
  ip_owner_exempt        boolean     NOT NULL DEFAULT true,
  sso_enabled            boolean     NOT NULL DEFAULT false,
  sso_enforced           boolean     NOT NULL DEFAULT false,
  sso_provider           text        CHECK (sso_provider IS NULL OR sso_provider IN ('google', 'microsoft', 'oidc')),
  sso_issuer             text,
  sso_client_id          text,
  sso_client_secret_enc  text,       -- AES-GCM (lib/secret-box), never returned by the API
  sso_domains            text[]      NOT NULL DEFAULT '{}',
  -- #100 privacy
  privacy_laws           text[]      NOT NULL DEFAULT '{}',
  consent_text           text,
  dsr_contact_email      text,
  -- #102 backups / recycle bin
  recycle_bin_days       integer     NOT NULL DEFAULT 30 CHECK (recycle_bin_days BETWEEN 1 AND 90),
  backup_schedule        text        NOT NULL DEFAULT 'off' CHECK (backup_schedule IN ('off', 'daily', 'weekly')),
  backup_keep            integer     NOT NULL DEFAULT 4 CHECK (backup_keep BETWEEN 1 AND 30),
  backup_next_at         timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_governance_settings_backup_due
  ON public.governance_settings (backup_next_at) WHERE backup_schedule <> 'off';
-- SSO sign-in finds the account by the email domain.
CREATE INDEX IF NOT EXISTS idx_governance_settings_sso_domains
  ON public.governance_settings USING gin (sso_domains) WHERE sso_enabled;

-- ── #99 Teams and per-member record scope ───────────────────────────────────
CREATE TABLE IF NOT EXISTS public.governance_teams (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name        text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  lead_id     uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_governance_teams_user ON public.governance_teams (user_id);
CREATE INDEX IF NOT EXISTS idx_governance_teams_lead ON public.governance_teams (lead_id) WHERE lead_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.governance_team_members (
  team_id     uuid        NOT NULL REFERENCES public.governance_teams(id) ON DELETE CASCADE,
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,  -- account owner
  member_id   uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_governance_team_members_user ON public.governance_team_members (user_id, member_id);
CREATE INDEX IF NOT EXISTS idx_governance_team_members_member ON public.governance_team_members (member_id);

CREATE TABLE IF NOT EXISTS public.governance_member_scopes (
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,  -- account owner
  member_id   uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  scope       text        NOT NULL CHECK (scope IN ('all', 'team', 'own')),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_governance_member_scopes_member ON public.governance_member_scopes (member_id);

-- ── #100 Audit trail ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.audit_events (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,  -- account owner
  actor_id     uuid        REFERENCES public.users(id) ON DELETE SET NULL,          -- NULL = system / API key
  actor_label  text,
  via          text        NOT NULL DEFAULT 'dashboard' CHECK (via IN ('dashboard', 'api', 'mobile', 'system', 'agency')),
  action       text        NOT NULL CHECK (char_length(action) BETWEEN 1 AND 60),
  entity_type  text        NOT NULL CHECK (char_length(entity_type) BETWEEN 1 AND 40),
  entity_id    text,
  summary      text,
  before       jsonb,
  after        jsonb,
  ip_address   text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_events_user_time ON public.audit_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_entity ON public.audit_events (user_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_events_actor ON public.audit_events (actor_id) WHERE actor_id IS NOT NULL;

-- ── #100 Consent log (append-only: a withdrawal is a new row) ───────────────
CREATE TABLE IF NOT EXISTS public.consent_records (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id   uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  phone        text,
  status       text        NOT NULL CHECK (status IN ('granted', 'withdrawn')),
  channel      text        NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp', 'sms', 'email', 'web', 'in_person', 'phone_call', 'import', 'api')),
  purpose      text        NOT NULL DEFAULT 'marketing' CHECK (purpose IN ('marketing', 'service', 'transactional', 'profiling', 'all')),
  source       text,       -- where it was captured (form name, keyword, campaign…)
  text_shown   text,       -- the exact wording the person agreed to / saw
  law          text        CHECK (law IS NULL OR law IN ('sa_pdpl', 'tr_kvkk', 'eg_pdpl', 'gdpr', 'other')),
  evidence     jsonb,
  recorded_by  uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  ip_address   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_consent_records_user_time ON public.consent_records (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_consent_records_contact ON public.consent_records (contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_consent_records_phone ON public.consent_records (user_id, phone);
CREATE INDEX IF NOT EXISTS idx_consent_records_recorded_by ON public.consent_records (recorded_by) WHERE recorded_by IS NOT NULL;

-- ── #100 Data subject requests (export / erase / anonymise) ─────────────────
CREATE TABLE IF NOT EXISTS public.privacy_requests (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id     uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  contact_label  text,       -- masked phone kept after an erase
  kind           text        NOT NULL CHECK (kind IN ('export', 'erase', 'anonymise')),
  status         text        NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'failed')),
  details        jsonb,
  requested_by   uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_privacy_requests_user ON public.privacy_requests (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_privacy_requests_contact ON public.privacy_requests (contact_id);
CREATE INDEX IF NOT EXISTS idx_privacy_requests_by ON public.privacy_requests (requested_by) WHERE requested_by IS NOT NULL;

-- ── #101 Sign-in sessions (one row per issued session; `sid` JWT claim) ─────
-- Tokens issued before this migration have no sid and keep working until they
-- expire or token_version is bumped (unchanged behaviour).
CREATE TABLE IF NOT EXISTS public.auth_sessions (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,  -- the person signed in
  account_id    uuid        REFERENCES public.users(id) ON DELETE CASCADE,           -- their account (owner) at sign-in
  method        text        NOT NULL DEFAULT 'password',
  device        text,
  ip_address    text,
  user_agent    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz,
  revoked_at    timestamptz,
  revoked_by    uuid        REFERENCES public.users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON public.auth_sessions (user_id, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_account ON public.auth_sessions (account_id, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_revoked_by ON public.auth_sessions (revoked_by) WHERE revoked_by IS NOT NULL;

-- One-time SSO sign-in state (state → nonce + PKCE verifier), 10 minutes.
CREATE TABLE IF NOT EXISTS public.sso_login_states (
  state_hash     text        PRIMARY KEY,
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,  -- account owner
  nonce          text        NOT NULL,
  code_verifier  text        NOT NULL,
  redirect_to    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sso_login_states_user ON public.sso_login_states (user_id);
CREATE INDEX IF NOT EXISTS idx_sso_login_states_expiry ON public.sso_login_states (expires_at);

-- ── #102 Recycle bin (snapshot of a deleted record; restore re-inserts it) ──
CREATE TABLE IF NOT EXISTS public.recycle_bin (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  entity_type  text        NOT NULL CHECK (entity_type IN ('deal', 'contact', 'task', 'ticket')),
  entity_id    uuid        NOT NULL,
  label        text,
  data         jsonb       NOT NULL,
  children     jsonb,
  deleted_by   uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  deleted_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  restored_at  timestamptz,
  restored_by  uuid        REFERENCES public.users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_recycle_bin_user ON public.recycle_bin (user_id, deleted_at DESC);
CREATE INDEX IF NOT EXISTS idx_recycle_bin_expiry ON public.recycle_bin (expires_at) WHERE restored_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_recycle_bin_deleted_by ON public.recycle_bin (deleted_by) WHERE deleted_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_recycle_bin_restored_by ON public.recycle_bin (restored_by) WHERE restored_by IS NOT NULL;

-- ── #102 Retention policies (never on by default; confirmed by the owner) ──
CREATE TABLE IF NOT EXISTS public.retention_policies (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  target         text        NOT NULL CHECK (target IN ('messages', 'files', 'audit')),
  days           integer     NOT NULL CHECK (days BETWEEN 7 AND 3650),
  enabled        boolean     NOT NULL DEFAULT false,
  confirmed_at   timestamptz,
  confirmed_by   uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  last_run_at    timestamptz,
  last_deleted   integer     NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, target)
);
CREATE INDEX IF NOT EXISTS idx_retention_policies_enabled ON public.retention_policies (last_run_at) WHERE enabled;
CREATE INDEX IF NOT EXISTS idx_retention_policies_confirmed_by ON public.retention_policies (confirmed_by) WHERE confirmed_by IS NOT NULL;

-- ── #102 Account backups (zip in the private crm-files bucket) ──────────────
CREATE TABLE IF NOT EXISTS public.account_backups (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status       text        NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ready', 'failed')),
  trigger      text        NOT NULL DEFAULT 'manual' CHECK (trigger IN ('manual', 'scheduled')),
  format       text        NOT NULL DEFAULT 'json' CHECK (format IN ('json', 'csv')),
  path         text,
  size_bytes   bigint,
  counts       jsonb,
  error        text,
  created_by   uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX IF NOT EXISTS idx_account_backups_user ON public.account_backups (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_account_backups_created_by ON public.account_backups (created_by) WHERE created_by IS NOT NULL;

-- ── #105 Agency workspaces (linked accounts with delegated access) ──────────
-- agency_id = the agency account owner; client_id = the client account owner.
-- A link only grants access once the client accepts it, and either side can
-- end it. Access runs as a team member of the client with `role`/`permissions`.
CREATE TABLE IF NOT EXISTS public.workspace_links (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  client_id          uuid        REFERENCES public.users(id) ON DELETE CASCADE,   -- NULL until accepted
  invite_email       text,
  invite_token_hash  text,
  label              text,
  status             text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked', 'declined')),
  role               text        NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'agent', 'viewer')),
  permissions        jsonb,
  invited_by         uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz,
  accepted_at        timestamptz,
  revoked_at         timestamptz,
  revoked_by         uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  CHECK (client_id IS NULL OR client_id <> agency_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_workspace_links_active ON public.workspace_links (agency_id, client_id) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS uq_workspace_links_token ON public.workspace_links (invite_token_hash) WHERE invite_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_workspace_links_agency ON public.workspace_links (agency_id, status);
CREATE INDEX IF NOT EXISTS idx_workspace_links_client ON public.workspace_links (client_id, status);
CREATE INDEX IF NOT EXISTS idx_workspace_links_invited_by ON public.workspace_links (invited_by) WHERE invited_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_workspace_links_revoked_by ON public.workspace_links (revoked_by) WHERE revoked_by IS NOT NULL;

-- ── Server-only access ──────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'governance_settings', 'governance_teams', 'governance_team_members', 'governance_member_scopes',
    'audit_events', 'consent_records', 'privacy_requests', 'auth_sessions', 'sso_login_states',
    'recycle_bin', 'retention_policies', 'account_backups', 'workspace_links'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
