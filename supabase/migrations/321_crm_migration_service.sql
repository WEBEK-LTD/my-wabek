-- 321: "We migrate you" service + self-serve importers (#130). Additive, idempotent.
--
--   migration_projects        a migration request (in-app or from the public /migrate
--                             page) handled by the WABEK team: source CRM, data size,
--                             contact, preferred time, price / free reason, checklist,
--                             status — the customer sees status, checklist and
--                             customer-visible notes.
--   migration_project_events  status history and notes (customer-visible unless internal)
--   contact_import_jobs       (from 150) widened: new sources, dry runs, rollback,
--                             link to a migration project
--   contact_import_items      what one import batch created / changed (rollback)
--   plans: allow_migration_service (all tiers on first run), max_migration_projects
--   system_settings 'migration_service': price + "free for annual plans" (admin setting)
--
-- All tables are server-only (service role), like 150.

DO $$
DECLARE first_run boolean;
BEGIN
  first_run := NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'allow_migration_service');

  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_migration_service boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_migration_projects  integer DEFAULT 0;

  -- Every tier may ask for a migration; open projects at a time grow with the tier.
  IF first_run THEN
    UPDATE public.plans SET allow_migration_service = true, max_migration_projects = 1 WHERE name ILIKE 'free' OR name ILIKE 'starter';
    UPDATE public.plans SET allow_migration_service = true, max_migration_projects = 2 WHERE name ILIKE 'pro';
    UPDATE public.plans SET allow_migration_service = true, max_migration_projects = 5 WHERE name ILIKE 'business';
  END IF;
END $$;

-- Admin setting: price of the service and whether annual plans get it free.
INSERT INTO public.system_settings (key, value)
SELECT 'migration_service', '{"free_for_annual": true, "prices": {"lt_1k": 49, "1k_10k": 99, "10k_50k": 199}, "currency": "USD", "enabled": true}'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM public.system_settings WHERE key = 'migration_service');

CREATE TABLE IF NOT EXISTS public.migration_projects (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        REFERENCES public.users(id) ON DELETE CASCADE, -- null = public lead (no account yet)
  origin          text        NOT NULL DEFAULT 'app' CHECK (origin IN ('app', 'public')),
  source_crm      text        NOT NULL CHECK (source_crm IN ('hubspot', 'zoho_crm', 'pipedrive', 'salesforce', 'bitrix24', 'kommo',
                                                             'zoho_bigin', 'google_contacts', 'whatsapp_business', 'excel', 'other')),
  source_other    text        CHECK (source_other IS NULL OR char_length(source_other) <= 80),
  data_size       text        NOT NULL CHECK (data_size IN ('lt_1k', '1k_10k', '10k_50k', '50k_plus')),
  record_types    text[]      NOT NULL DEFAULT ARRAY['contacts']::text[],
  contact_name    text        NOT NULL CHECK (char_length(contact_name) BETWEEN 1 AND 120),
  contact_email   text        NOT NULL CHECK (char_length(contact_email) <= 200),
  contact_phone   text        CHECK (contact_phone IS NULL OR char_length(contact_phone) <= 20),
  company         text        CHECK (company IS NULL OR char_length(company) <= 120),
  preferred_date  date,
  preferred_slot  text        CHECK (preferred_slot IS NULL OR preferred_slot IN ('morning', 'afternoon', 'evening', 'any')),
  timezone        text,
  notes           text        CHECK (notes IS NULL OR char_length(notes) <= 2000),
  language        text        CHECK (language IS NULL OR language IN ('en', 'ar', 'fr', 'tr')),
  status          text        NOT NULL DEFAULT 'requested'
                  CHECK (status IN ('requested', 'scheduled', 'in_progress', 'review', 'done', 'cancelled')),
  billing         text        NOT NULL DEFAULT 'paid' CHECK (billing IN ('free_annual', 'free_admin', 'paid', 'quote')),
  price           numeric(10,2) NOT NULL DEFAULT 0,
  currency        text        NOT NULL DEFAULT 'USD',
  scheduled_at    timestamptz,
  checklist       jsonb       NOT NULL DEFAULT '[]'::jsonb, -- [{ key, done, done_at }]
  customer_note   text        CHECK (customer_note IS NULL OR char_length(customer_note) <= 2000),
  admin_note      text        CHECK (admin_note IS NULL OR char_length(admin_note) <= 4000),
  assigned_to     uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_by      uuid,       -- team member (null = owner / public)
  ip_hash         text,       -- public leads (rate limiting / abuse review)
  completed_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_migration_projects_user     ON public.migration_projects (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_migration_projects_status   ON public.migration_projects (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_migration_projects_assigned ON public.migration_projects (assigned_to) WHERE assigned_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_migration_projects_email    ON public.migration_projects (lower(contact_email));

CREATE TABLE IF NOT EXISTS public.migration_project_events (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid        NOT NULL REFERENCES public.migration_projects(id) ON DELETE CASCADE,
  user_id     uuid        REFERENCES public.users(id) ON DELETE CASCADE,
  kind        text        NOT NULL DEFAULT 'status' CHECK (kind IN ('status', 'note', 'checklist', 'import')),
  status      text,
  note        text        CHECK (note IS NULL OR char_length(note) <= 2000),
  internal    boolean     NOT NULL DEFAULT false,
  actor       text        NOT NULL DEFAULT 'customer' CHECK (actor IN ('customer', 'admin', 'system')),
  actor_id    uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_migration_events_project ON public.migration_project_events (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_migration_events_user    ON public.migration_project_events (user_id);

-- ── Import batches (contact_import_jobs from 150): new sources, dry run, rollback ──
ALTER TABLE public.contact_import_jobs ADD COLUMN IF NOT EXISTS dry_run        boolean     NOT NULL DEFAULT false;
ALTER TABLE public.contact_import_jobs ADD COLUMN IF NOT EXISTS notes_count    integer     NOT NULL DEFAULT 0;
ALTER TABLE public.contact_import_jobs ADD COLUMN IF NOT EXISTS rolled_back_at timestamptz;
ALTER TABLE public.contact_import_jobs ADD COLUMN IF NOT EXISTS rolled_back_by uuid;
ALTER TABLE public.contact_import_jobs ADD COLUMN IF NOT EXISTS rollback_result jsonb;
ALTER TABLE public.contact_import_jobs ADD COLUMN IF NOT EXISTS project_id     uuid REFERENCES public.migration_projects(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_contact_import_jobs_project ON public.contact_import_jobs (project_id) WHERE project_id IS NOT NULL;

-- Widen the source / status lists (same names as lib/integrations/importers).
ALTER TABLE public.contact_import_jobs DROP CONSTRAINT IF EXISTS contact_import_jobs_source_check;
ALTER TABLE public.contact_import_jobs ADD CONSTRAINT contact_import_jobs_source_check CHECK (source IN (
  'csv', 'xlsx', 'hubspot', 'zoho_crm', 'pipedrive', 'salesforce', 'bitrix24', 'kommo', 'zoho_bigin',
  'google_contacts', 'vcard', 'whatsapp_chat'));
ALTER TABLE public.contact_import_jobs DROP CONSTRAINT IF EXISTS contact_import_jobs_status_check;
ALTER TABLE public.contact_import_jobs ADD CONSTRAINT contact_import_jobs_status_check CHECK (status IN (
  'running', 'done', 'failed', 'rolled_back'));

CREATE TABLE IF NOT EXISTS public.contact_import_items (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id      uuid        NOT NULL REFERENCES public.contact_import_jobs(id) ON DELETE CASCADE,
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id  uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  note_id     uuid        REFERENCES public.crm_notes(id) ON DELETE SET NULL,
  action      text        NOT NULL CHECK (action IN ('created', 'updated', 'note')),
  before      jsonb,      -- updated: the fields as they were (name, email, tags, variables)
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contact_import_items_job     ON public.contact_import_items (job_id);
CREATE INDEX IF NOT EXISTS idx_contact_import_items_user    ON public.contact_import_items (user_id);
CREATE INDEX IF NOT EXISTS idx_contact_import_items_contact ON public.contact_import_items (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contact_import_items_note    ON public.contact_import_items (note_id) WHERE note_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['migration_projects', 'migration_project_events', 'contact_import_items']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
