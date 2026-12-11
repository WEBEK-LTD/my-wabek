-- 320: White-label mobile app for resellers (#124). Additive, idempotent.
--
--   brand_app_requests  one branded app per reseller account (name, ids, colours,
--                       icon / splash in the private crm-files bucket, store
--                       account choice, store listing texts, build / store status)
--   brand_app_events    status history and notes (customer-visible unless internal)
--   plans: allow_branded_app (Business only on first run), max_branded_apps
--
-- The app is built by .github/workflows/mobile-brand-build.yml (workflow_dispatch
-- with the request's brand key) from the brand JSON served to the workflow by
-- /api/brand-apps/build-config. Nothing here touches the default WABEK app.
--
-- All tables are server-only (service role), like 150 / 170.

DO $$
DECLARE first_run boolean;
BEGIN
  first_run := NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'allow_branded_app');

  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_branded_app boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_branded_apps  integer DEFAULT 0;

  -- Free / Starter / Pro: none. Business (resellers): one branded app.
  IF first_run THEN
    UPDATE public.plans SET allow_branded_app = true, max_branded_apps = 1 WHERE name ILIKE 'business';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.brand_app_requests (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  brand_key        text        NOT NULL UNIQUE CHECK (brand_key ~ '^[A-Z][A-Z0-9_]{2,29}$'), -- secrets prefix BRAND_<KEY>_*
  app_name         text        NOT NULL CHECK (char_length(app_name) BETWEEN 2 AND 30),
  short_name       text        CHECK (short_name IS NULL OR char_length(short_name) BETWEEN 2 AND 12),
  slug             text        NOT NULL CHECK (slug ~ '^[a-z][a-z0-9-]{2,39}$'),
  scheme           text        NOT NULL CHECK (scheme ~ '^[a-z][a-z0-9]{2,29}$'),
  ios_bundle_id    text        NOT NULL CHECK (ios_bundle_id ~ '^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z][A-Za-z0-9-]*){2,}$'),
  android_package  text        NOT NULL CHECK (android_package ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$'),
  primary_color    text        NOT NULL DEFAULT '#12B5BE' CHECK (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  accent_color     text        NOT NULL DEFAULT '#8BE07A' CHECK (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  background_color text        NOT NULL DEFAULT '#021A1D' CHECK (background_color ~ '^#[0-9A-Fa-f]{6}$'),
  icon_path        text,       -- crm-files: <owner>/brand-app/icon-<ts>.png
  icon_meta        jsonb       NOT NULL DEFAULT '{}'::jsonb, -- { width, height, bytes, mime, alpha }
  splash_path      text,
  splash_meta      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  api_base_url     text        NOT NULL DEFAULT 'https://waabek.com',
  support_email    text,
  privacy_url      text,
  store_option     text        NOT NULL DEFAULT 'wabek' CHECK (store_option IN ('own', 'wabek')),
  apple_team_id    text        CHECK (apple_team_id IS NULL OR apple_team_id ~ '^[A-Z0-9]{10}$'),
  apple_account_email text,
  google_developer_name text,
  google_account_email  text,
  listing          jsonb       NOT NULL DEFAULT '{}'::jsonb, -- { en: { title, subtitle, short, full, keywords }, ar: {…} }
  status           text        NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft', 'requested', 'changes_needed', 'building', 'in_review', 'live', 'rejected')),
  status_note      text,       -- latest customer-visible note from the WABEK team
  ios_store_url    text,
  android_store_url text,
  last_build_at    timestamptz,
  last_build_run_url text,
  last_build_platform text     CHECK (last_build_platform IS NULL OR last_build_platform IN ('both', 'android', 'ios')),
  build_count      integer     NOT NULL DEFAULT 0,
  submitted_at     timestamptz,
  live_at          timestamptz,
  created_by       uuid,       -- team member (null = owner)
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_brand_app_requests_user   ON public.brand_app_requests (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_brand_app_requests_status ON public.brand_app_requests (status, updated_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_brand_app_ios_bundle ON public.brand_app_requests (lower(ios_bundle_id));
CREATE UNIQUE INDEX IF NOT EXISTS uq_brand_app_android_pkg ON public.brand_app_requests (android_package);

CREATE TABLE IF NOT EXISTS public.brand_app_events (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id  uuid        NOT NULL REFERENCES public.brand_app_requests(id) ON DELETE CASCADE,
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind        text        NOT NULL DEFAULT 'status' CHECK (kind IN ('status', 'note', 'build')),
  status      text,
  note        text        CHECK (note IS NULL OR char_length(note) <= 2000),
  internal    boolean     NOT NULL DEFAULT false, -- admin-only notes
  actor       text        NOT NULL DEFAULT 'customer' CHECK (actor IN ('customer', 'admin', 'system')),
  actor_id    uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_brand_app_events_request ON public.brand_app_events (request_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_brand_app_events_user    ON public.brand_app_events (user_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['brand_app_requests', 'brand_app_events']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
