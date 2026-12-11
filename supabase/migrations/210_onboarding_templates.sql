-- 210: Onboarding — setup wizard state (#47), industry template packs (#46) and
-- clearly-labelled sample data (#47). Additive and idempotent: safe to re-run.
--
-- Every row belongs to the account owner (user_id = owner id). Tables are
-- server-only (RLS on, no anon/authenticated grants) like 026/030/042/170: the
-- app reads and writes them with the service role behind requireMemberAccess.
--
-- The application tolerates this migration not being applied yet: the wizard
-- falls back to the derived checklist, template packs report "not set up yet".

-- ── Setup wizard state (one row per account) ─────────────────────────────────
CREATE TABLE IF NOT EXISTS public.onboarding_state (
  user_id          uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  industry         text        CHECK (industry IS NULL OR industry ~ '^[a-z_]{2,40}$'),
  -- Steps the owner finished or skipped in the wizard: { "<step>": "done" | "skipped" }.
  steps            jsonb       NOT NULL DEFAULT '{}'::jsonb,
  completed_at     timestamptz,
  -- Hides the dashboard checklist widget (the wizard stays reachable).
  dismissed_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- ── Template pack installs ────────────────────────────────────────────────────
-- One row per (account, pack). Uninstall keeps the row (status 'uninstalled')
-- so a later re-apply is recognised; it never deletes what the pack created.
CREATE TABLE IF NOT EXISTS public.template_pack_installs (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  pack_id          text        NOT NULL CHECK (pack_id ~ '^[a-z_]{2,40}$'),
  pack_version     integer     NOT NULL DEFAULT 1,
  language         text        NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'fr', 'tr')),
  status           text        NOT NULL DEFAULT 'installed' CHECK (status IN ('installed', 'uninstalled')),
  -- Counts of what the last apply created / found / skipped, for the UI.
  summary          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  installed_by     uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  installed_at     timestamptz NOT NULL DEFAULT now(),
  uninstalled_at   timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, pack_id)
);
CREATE INDEX IF NOT EXISTS idx_tpl_installs_user ON public.template_pack_installs (user_id, status);
CREATE INDEX IF NOT EXISTS idx_tpl_installs_by ON public.template_pack_installs (installed_by) WHERE installed_by IS NOT NULL;

-- Every object a pack created (or adopted because it already existed), keyed by
-- the pack's stable item key: makes apply idempotent and lets uninstall detach.
--   kind: pipeline | field | tag | lifecycle | quick_reply | message_template |
--         automation | automation_preset | appointment_service | kb_article
CREATE TABLE IF NOT EXISTS public.template_pack_items (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  install_id       uuid        NOT NULL REFERENCES public.template_pack_installs(id) ON DELETE CASCADE,
  kind             text        NOT NULL CHECK (kind ~ '^[a-z_]{2,40}$'),
  item_key         text        NOT NULL CHECK (char_length(item_key) BETWEEN 1 AND 120),
  -- Row id in the owning table (null for stored-only presets / message template drafts).
  ref_id           uuid,
  -- 'created' by the pack, 'existing' (adopted, never touched), 'stored' (preset kept for later).
  state            text        NOT NULL DEFAULT 'created' CHECK (state IN ('created', 'existing', 'stored')),
  data             jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (install_id, kind, item_key)
);
CREATE INDEX IF NOT EXISTS idx_tpl_items_user ON public.template_pack_items (user_id, kind);
CREATE INDEX IF NOT EXISTS idx_tpl_items_install ON public.template_pack_items (install_id);

-- ── Sample data flags ─────────────────────────────────────────────────────────
-- Sample contacts / deals are created by the wizard, shown with a "Sample"
-- badge, never messaged (sample contacts are also opted out and use the
-- reserved +999 test prefix) and removed in one click.
ALTER TABLE public.contacts  ADD COLUMN IF NOT EXISTS is_sample boolean NOT NULL DEFAULT false;
ALTER TABLE public.crm_deals ADD COLUMN IF NOT EXISTS is_sample boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_contacts_user_sample  ON public.contacts (user_id)  WHERE is_sample;
CREATE INDEX IF NOT EXISTS idx_crm_deals_user_sample ON public.crm_deals (user_id) WHERE is_sample;

-- ── Industry lifecycle labels ─────────────────────────────────────────────────
-- The six lifecycle stages stay fixed (contacts_lifecycle_stage_chk); an account
-- may show its own words for them, e.g. { "lead": "Inquiry", "customer": "Buyer" }.
-- Template packs fill only the stages that have no label yet.
ALTER TABLE public.crm_settings ADD COLUMN IF NOT EXISTS lifecycle_labels jsonb NOT NULL DEFAULT '{}'::jsonb;

-- ── Lockdown: server-only tables ──────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['onboarding_state', 'template_pack_installs', 'template_pack_items'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
