-- 232: CRM — custom objects (roadmap #97).
--
--  * crm_object_types — account-defined objects (Property, Car, Course,
--    Booking unit …): key, singular / plural label, icon, typed fields
--    (same types as the contact custom fields, lib/crm/core.ts FIELD_TYPES,
--    plus `required`), the primary field shown as the record title, and the
--    relations a record may have (contact / company / deal).
--    `source` records who created it ('manual', 'api', 'template:<id>').
--  * crm_object_records — one row per record: values (key → string, the
--    same normalised strings as contacts.variables), the derived title, and
--    optional links to a contact, a company and a deal.
--
-- RLS on, no policies (service role only). Additive and idempotent.
-- Runs after 230 (crm_companies).

CREATE TABLE IF NOT EXISTS public.crm_object_types (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  key           text        NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{1,39}$'),
  label         text        NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60),
  label_plural  text        NOT NULL CHECK (char_length(label_plural) BETWEEN 1 AND 60),
  icon          text        NOT NULL DEFAULT 'cube' CHECK (char_length(icon) BETWEEN 1 AND 30),
  description   text        CHECK (description IS NULL OR char_length(description) <= 500),
  -- [{ key, label, type, options, currency, required }]
  fields        jsonb       NOT NULL DEFAULT '[]'::jsonb,
  primary_field text        NOT NULL CHECK (char_length(primary_field) BETWEEN 1 AND 64),
  -- { contact: bool, company: bool, deal: bool }
  relations     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  source        text        NOT NULL DEFAULT 'manual' CHECK (char_length(source) BETWEEN 1 AND 60),
  position      integer     NOT NULL DEFAULT 0,
  created_by    uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, key)
);
CREATE INDEX IF NOT EXISTS idx_crm_object_types_user ON public.crm_object_types (user_id, position);
CREATE INDEX IF NOT EXISTS idx_crm_object_types_created_by ON public.crm_object_types (created_by) WHERE created_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.crm_object_records (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  type_id      uuid        NOT NULL REFERENCES public.crm_object_types(id) ON DELETE CASCADE,
  title        text        NOT NULL DEFAULT '' CHECK (char_length(title) <= 300),
  "values"     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  contact_id   uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  company_id   uuid        REFERENCES public.crm_companies(id) ON DELETE SET NULL,
  deal_id      uuid        REFERENCES public.crm_deals(id) ON DELETE SET NULL,
  external_id  text        CHECK (external_id IS NULL OR char_length(external_id) <= 120),
  created_by   uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_object_records_type ON public.crm_object_records (type_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_object_records_user ON public.crm_object_records (user_id, type_id);
CREATE INDEX IF NOT EXISTS idx_crm_object_records_contact ON public.crm_object_records (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_object_records_company ON public.crm_object_records (company_id) WHERE company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_object_records_deal ON public.crm_object_records (deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_object_records_created_by ON public.crm_object_records (created_by) WHERE created_by IS NOT NULL;
-- Upsert by external id (API / import). Not partial, so ON CONFLICT (type_id,
-- external_id) can infer it; NULL external ids never conflict.
CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_object_records_external_id ON public.crm_object_records (type_id, external_id);

ALTER TABLE public.crm_object_types   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_object_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.crm_object_types, public.crm_object_records FROM anon, authenticated;
GRANT ALL ON TABLE public.crm_object_types, public.crm_object_records TO service_role;
