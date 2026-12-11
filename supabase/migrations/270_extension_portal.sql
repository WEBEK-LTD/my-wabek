-- 270: Chrome extension for WhatsApp Web (#112) + customer portal (#113).
-- Additive and idempotent: safe to re-run.
--
-- Every row belongs to the account owner (user_id = owner id). All tables are
-- server-only (RLS on, no anon/authenticated grants) like 170: the app reads
-- and writes them with the service role behind requireMemberAccess, the
-- extension token check (lib/extension/auth.ts) or the portal session check
-- (lib/portal/session.ts).
--
-- Secrets are never stored in clear: pairing codes, extension tokens and
-- portal session tokens are kept as SHA-256 hashes only.
--
-- The application tolerates this migration not being applied yet: the pages
-- show a "not set up yet" state and the endpoints answer 503 not_migrated.

-- ── Plan gating ───────────────────────────────────────────────────────────────
--   allow_chrome_extension   side panel on web.whatsapp.com     Pro, Business
--   max_extension_devices    paired browsers per account (-1 ∞) Pro 5, Business -1
--   allow_customer_portal    branded customer portal            Pro, Business
-- Column defaults are the closed (Free) values; the named tiers are set only
-- on the first run (re-running never overrides an admin edit).
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_chrome_extension boolean NOT NULL DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_extension_devices  integer NOT NULL DEFAULT 0;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_customer_portal  boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.system_settings WHERE key = 'migration_270_plan_defaults') THEN
    UPDATE public.plans SET allow_chrome_extension = true, max_extension_devices = 5, allow_customer_portal = true
    WHERE name ILIKE 'pro';
    UPDATE public.plans SET allow_chrome_extension = true, max_extension_devices = -1, allow_customer_portal = true
    WHERE name ILIKE 'business';
    INSERT INTO public.system_settings (key, value, updated_at)
      VALUES ('migration_270_plan_defaults', '{"done": true}'::jsonb, now())
      ON CONFLICT (key) DO NOTHING;
  END IF;
EXCEPTION WHEN undefined_table THEN
  UPDATE public.plans SET allow_chrome_extension = true, max_extension_devices = 5, allow_customer_portal = true
  WHERE name ILIKE 'pro' AND allow_chrome_extension = false AND max_extension_devices = 0 AND allow_customer_portal = false;
  UPDATE public.plans SET allow_chrome_extension = true, max_extension_devices = -1, allow_customer_portal = true
  WHERE name ILIKE 'business' AND allow_chrome_extension = false AND max_extension_devices = 0 AND allow_customer_portal = false;
END $$;

-- ── Chrome extension: pairing codes ───────────────────────────────────────────
-- A short-lived code shown once in the dashboard (Settings → Chrome extension),
-- typed into the extension and exchanged for a scoped token. Single use.
CREATE TABLE IF NOT EXISTS public.extension_pairing_codes (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE, -- account owner
  actor_user_id uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE, -- who paired (owner or team member)
  code_hash     text        NOT NULL UNIQUE,
  label         text,
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ext_pairing_user  ON public.extension_pairing_codes(user_id);
CREATE INDEX IF NOT EXISTS idx_ext_pairing_actor ON public.extension_pairing_codes(actor_user_id);

-- ── Chrome extension: paired browsers ─────────────────────────────────────────
-- The token itself is shown to the extension once; only its hash is kept.
-- token_version = users.token_version at pairing time: "log out everywhere"
-- and password changes end extension sessions too.
CREATE TABLE IF NOT EXISTS public.extension_sessions (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  actor_user_id uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash    text        NOT NULL UNIQUE,
  token_hint    text,       -- last 4 characters, for display
  label         text,       -- device name typed by the user
  user_agent    text,
  token_version integer     NOT NULL DEFAULT 0,
  last_used_at  timestamptz,
  last_ip       text,
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ext_sessions_user  ON public.extension_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_ext_sessions_actor ON public.extension_sessions(actor_user_id);

-- ── Customer portal: account settings ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.portal_settings (
  user_id         uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  enabled         boolean     NOT NULL DEFAULT false,
  slug            text        UNIQUE CHECK (slug IS NULL OR slug ~ '^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$'),
  business_name   text,
  logo_url        text,
  brand_color     text        NOT NULL DEFAULT '#12B5BE' CHECK (brand_color ~ '^#[0-9A-Fa-f]{6}$'),
  welcome_text    text,
  support_phone   text,
  support_email   text,
  -- Which sections customers see; unknown keys are ignored by the app.
  sections        jsonb       NOT NULL DEFAULT '{"orders":true,"invoices":true,"quotes":true,"tickets":true,"appointments":true,"warranties":true,"files":true,"loyalty":true,"profile":true}'::jsonb,
  allow_ticket_create boolean NOT NULL DEFAULT true,
  instance_id     uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL, -- number that sends the login code; null = default
  session_days    integer     NOT NULL DEFAULT 30 CHECK (session_days BETWEEN 1 AND 90),
  custom_domain   text,       -- notes only: the owner points a CNAME here (see docs)
  default_language text       CHECK (default_language IS NULL OR default_language IN ('en','ar','fr','tr')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_portal_settings_instance ON public.portal_settings(instance_id);

-- ── Customer portal: sessions ─────────────────────────────────────────────────
-- One row per signed-in customer device. A session is bound to ONE contact of
-- ONE account: every portal query filters by both.
CREATE TABLE IF NOT EXISTS public.portal_sessions (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id   uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  phone        text        NOT NULL,
  token_hash   text        NOT NULL UNIQUE,
  user_agent   text,
  ip           text,
  last_seen_at timestamptz,
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_portal_sessions_user    ON public.portal_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_portal_sessions_contact ON public.portal_sessions(contact_id);

-- ── Customer portal: login guard (rate limits + lockout per number) ──────────
CREATE TABLE IF NOT EXISTS public.portal_login_guards (
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  phone            text        NOT NULL,
  otp_id           uuid,       -- latest otp_codes row sent to this number
  sends            integer     NOT NULL DEFAULT 0,
  send_window_at   timestamptz,
  failures         integer     NOT NULL DEFAULT 0,
  locked_until     timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, phone)
);

-- ── Customer portal: activity (what customers did in the portal) ─────────────
CREATE TABLE IF NOT EXISTS public.portal_activity (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id  uuid        REFERENCES public.contacts(id) ON DELETE CASCADE,
  kind        text        NOT NULL,
  meta        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_portal_activity_user    ON public.portal_activity(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_portal_activity_contact ON public.portal_activity(contact_id);

-- ── RLS: server-only tables ───────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['extension_pairing_codes','extension_sessions','portal_settings','portal_sessions','portal_login_guards','portal_activity']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

-- ── Files the account chose to share in the customer's portal ────────────────
-- (contact_files, migration 164). Off by default: nothing is shared until the
-- account ticks "Show in customer portal" on a file.
DO $$
BEGIN
  ALTER TABLE public.contact_files ADD COLUMN IF NOT EXISTS shared_with_customer boolean NOT NULL DEFAULT false;
  CREATE INDEX IF NOT EXISTS idx_contact_files_shared ON public.contact_files (contact_id) WHERE shared_with_customer;
EXCEPTION WHEN undefined_table THEN NULL; -- 164 not applied: the portal's file section stays empty
END $$;
