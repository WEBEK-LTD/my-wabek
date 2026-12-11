-- 230: CRM — companies / B2B (roadmap #96).
--
--  * crm_companies — one row per company of an account: name, domain
--    (normalised: lower-case host without www., unique per account = dedupe),
--    industry, size band, address, owner (account person), phone, website,
--    notes, tags. Contacts belong to one company (many-to-one) with a role;
--    deals can be linked to a company.
--  * contacts.company_id / contacts.company_role, crm_deals.company_id.
--
-- Every row belongs to the account owner (user_id = owner's users.id). The
-- browser never talks to these tables: RLS on, no policies (service role).
-- Additive and idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS public.crm_companies (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name         text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  -- lower-case host, no scheme / path / leading "www." (lib/crm-companies/core.ts normalizeDomain)
  domain       text        CHECK (domain IS NULL OR domain ~ '^[a-z0-9.-]{3,253}$'),
  industry     text        CHECK (industry IS NULL OR char_length(industry) <= 80),
  size         text        CHECK (size IS NULL OR size IN ('1-10', '11-50', '51-200', '201-500', '501-1000', '1000+')),
  phone        text        CHECK (phone IS NULL OR char_length(phone) <= 40),
  website      text        CHECK (website IS NULL OR char_length(website) <= 500),
  address      jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- { line, city, region, postal_code, country }
  owner_id     uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  tags         text[]      NOT NULL DEFAULT '{}',
  notes        text        CHECK (notes IS NULL OR char_length(notes) <= 10000),
  source       text        NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'import', 'api', 'auto')),
  created_by   uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
-- Dedupe by domain: one company per domain per account.
CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_companies_domain ON public.crm_companies (user_id, domain) WHERE domain IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_companies_user_name ON public.crm_companies (user_id, lower(name));
CREATE INDEX IF NOT EXISTS idx_crm_companies_user_updated ON public.crm_companies (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_companies_owner ON public.crm_companies (owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_companies_created_by ON public.crm_companies (created_by) WHERE created_by IS NOT NULL;

ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS company_id   uuid REFERENCES public.crm_companies(id) ON DELETE SET NULL;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS company_role text;
DO $$ BEGIN
  ALTER TABLE public.contacts ADD CONSTRAINT contacts_company_role_chk CHECK (company_role IS NULL OR char_length(company_role) <= 80);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS idx_contacts_company ON public.contacts (company_id) WHERE company_id IS NOT NULL;

ALTER TABLE public.crm_deals ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES public.crm_companies(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_crm_deals_company ON public.crm_deals (company_id) WHERE company_id IS NOT NULL;

ALTER TABLE public.crm_companies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.crm_companies FROM anon, authenticated;
GRANT ALL ON TABLE public.crm_companies TO service_role;
