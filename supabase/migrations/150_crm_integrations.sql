-- 150: CRM third-party connectors (roadmap #48, #49, #62, #64, #65, #66).
-- Additive and idempotent — safe to re-run.
--
--  * integration_connections — one row per connected provider account
--    (Salla / Zid / Shopify / Trendyol / ikas stores, Aramex / SMSA / Bosta /
--    Yurtiçi / MNG carriers, Daftra / Qoyod / Xero / QuickBooks / Foodics
--    accounting, Odoo / Zoho CRM). Secrets live in `credentials` as values
--    encrypted with lib/secret-box (AES-256-GCM, AAD bound to the row id) —
--    never plaintext. `webhook_token` is the random path segment of the
--    connection's inbound webhook URL (/api/integrations/hooks/<provider>/<token>).
--  * integration_records — raw sync store: the normalized order / customer /
--    cart / product / invoice / deal each connection imported or received.
--    lib/commerce (crm/commerce) is wired onto it at integration time.
--  * integration_events — activity log (webhooks in, pushes out, sends) and
--    the dedupe key that makes each WhatsApp notification go out once.
--  * integration_shipments — AWBs created / tracked through carriers, with the
--    last status sent on WhatsApp.
--  * contact_import_jobs — HubSpot / Zoho / Excel / CSV imports (#48).
--  * plans: allow_* / max_integration_connections (gating below).
--
-- All tables are server-only (service role), like 042 / 047.

CREATE TABLE IF NOT EXISTS public.integration_connections (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  provider            text        NOT NULL,
  category            text        NOT NULL CHECK (category IN ('store', 'shipping', 'accounting', 'crm')),
  status              text        NOT NULL DEFAULT 'connected'
                      CHECK (status IN ('pending', 'connected', 'error', 'disconnected')),
  display_name        text,
  external_account_id text,
  credentials         jsonb       NOT NULL DEFAULT '{}'::jsonb,  -- { key: "enc:v1:…" }
  settings            jsonb       NOT NULL DEFAULT '{}'::jsonb,  -- public fields + options
  webhook_token       text        NOT NULL,
  import_only         boolean     NOT NULL DEFAULT false,        -- Zoho connected for contact import only (Starter)
  sync_cursor         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  last_sync_at        timestamptz,
  last_webhook_at     timestamptz,
  last_error          text,
  last_error_at       timestamptz,
  created_by          uuid,                                      -- team member who connected it (null = owner)
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_integration_connections_user ON public.integration_connections (user_id, category);
CREATE UNIQUE INDEX IF NOT EXISTS integration_connections_webhook_token_uniq ON public.integration_connections (webhook_token);
-- A store / account belongs to one WABEK account at a time.
CREATE UNIQUE INDEX IF NOT EXISTS integration_connections_account_uniq
  ON public.integration_connections (provider, external_account_id)
  WHERE external_account_id IS NOT NULL AND status <> 'disconnected';

CREATE TABLE IF NOT EXISTS public.integration_records (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  connection_id  uuid        NOT NULL REFERENCES public.integration_connections(id) ON DELETE CASCADE,
  kind           text        NOT NULL CHECK (kind IN ('order', 'customer', 'cart', 'product', 'invoice', 'deal', 'contact')),
  external_id    text        NOT NULL,
  data           jsonb       NOT NULL DEFAULT '{}'::jsonb,       -- normalized shape (lib/integrations/types.ts)
  stage          text,                                           -- order stage / invoice status
  phone          text,
  contact_id     uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  local_ref      text,                                           -- id in lib/commerce once wired / linked invoice id
  synced_at      timestamptz NOT NULL DEFAULT now(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (connection_id, kind, external_id)
);

CREATE INDEX IF NOT EXISTS idx_integration_records_user ON public.integration_records (user_id, kind, synced_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_records_connection ON public.integration_records (connection_id, kind);
CREATE INDEX IF NOT EXISTS idx_integration_records_contact ON public.integration_records (contact_id) WHERE contact_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.integration_events (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  connection_id  uuid        REFERENCES public.integration_connections(id) ON DELETE CASCADE,
  direction      text        NOT NULL CHECK (direction IN ('in', 'out', 'sync', 'notify')),
  event          text        NOT NULL,
  status         text        NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'error', 'skipped')),
  external_id    text,
  detail         text,
  dedupe_key     text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_integration_events_user ON public.integration_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_events_connection ON public.integration_events (connection_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS integration_events_dedupe_uniq ON public.integration_events (dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.integration_shipments (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  connection_id    uuid        NOT NULL REFERENCES public.integration_connections(id) ON DELETE CASCADE,
  order_record_id  uuid        REFERENCES public.integration_records(id) ON DELETE SET NULL,
  order_reference  text,
  tracking_number  text        NOT NULL,
  tracking_url     text,
  label_url        text,
  stage            text        NOT NULL DEFAULT 'created',
  status_text      text,
  events           jsonb       NOT NULL DEFAULT '[]'::jsonb,
  recipient_phone  text,
  recipient_name   text,
  notify_whatsapp  boolean     NOT NULL DEFAULT true,
  last_notified_stage text,
  last_checked_at  timestamptz,
  delivered_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (connection_id, tracking_number)
);

CREATE INDEX IF NOT EXISTS idx_integration_shipments_user ON public.integration_shipments (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_shipments_poll ON public.integration_shipments (last_checked_at NULLS FIRST)
  WHERE stage NOT IN ('delivered', 'returned', 'cancelled');
CREATE INDEX IF NOT EXISTS idx_integration_shipments_order ON public.integration_shipments (order_record_id) WHERE order_record_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.contact_import_jobs (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  source        text        NOT NULL CHECK (source IN ('csv', 'xlsx', 'hubspot', 'zoho_crm')),
  file_name     text,
  status        text        NOT NULL DEFAULT 'done' CHECK (status IN ('running', 'done', 'failed')),
  mapping       jsonb       NOT NULL DEFAULT '{}'::jsonb,
  strategy      text        NOT NULL DEFAULT 'skip' CHECK (strategy IN ('skip', 'update', 'merge')),
  total_rows    integer     NOT NULL DEFAULT 0,
  created_count integer     NOT NULL DEFAULT 0,
  updated_count integer     NOT NULL DEFAULT 0,
  skipped_count integer     NOT NULL DEFAULT 0,
  invalid_count integer     NOT NULL DEFAULT 0,
  error         text,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);
CREATE INDEX IF NOT EXISTS idx_contact_import_jobs_user ON public.contact_import_jobs (user_id, created_at DESC);

-- Server-only tables (same lockdown as 042 / 047).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['integration_connections', 'integration_records', 'integration_events',
                           'integration_shipments', 'contact_import_jobs']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

-- ── Plan gating ───────────────────────────────────────────────────────────
--   Free:     nothing
--   Starter:  contact import from HubSpot / Zoho / Excel (#48), 1 connection (Zoho import)
--   Pro:      + store connectors (#64), shipping carriers (#62), 10 connections
--   Business: + accounting (#65), e-invoicing (#66), Odoo / Zoho CRM sync (#49), unlimited
-- New columns default to false / 0 so a plan that is not listed below gets nothing.
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_contact_import        boolean DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_store_connectors      boolean DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_shipping_connectors   boolean DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_accounting_connectors boolean DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_einvoicing            boolean DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_crm_connectors        boolean DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_integration_connections integer DEFAULT 0;

-- Only on the first run (when every row still has the column defaults), so an
-- admin's later edits in /admin/plans are not overwritten by a re-run.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.plans WHERE allow_contact_import = true OR allow_store_connectors = true
                 OR coalesce(max_integration_connections, 0) <> 0) THEN
    UPDATE public.plans SET allow_contact_import = false, allow_store_connectors = false, allow_shipping_connectors = false,
      allow_accounting_connectors = false, allow_einvoicing = false, allow_crm_connectors = false, max_integration_connections = 0
      WHERE name ILIKE 'free';
    UPDATE public.plans SET allow_contact_import = true, allow_store_connectors = false, allow_shipping_connectors = false,
      allow_accounting_connectors = false, allow_einvoicing = false, allow_crm_connectors = false, max_integration_connections = 1
      WHERE name ILIKE 'starter';
    UPDATE public.plans SET allow_contact_import = true, allow_store_connectors = true, allow_shipping_connectors = true,
      allow_accounting_connectors = false, allow_einvoicing = false, allow_crm_connectors = false, max_integration_connections = 10
      WHERE name ILIKE 'pro';
    UPDATE public.plans SET allow_contact_import = true, allow_store_connectors = true, allow_shipping_connectors = true,
      allow_accounting_connectors = true, allow_einvoicing = true, allow_crm_connectors = true, max_integration_connections = -1
      WHERE name ILIKE 'business';
  END IF;
END $$;

-- ── COD orders from the store connectors (crm/quick-wins, migration 120) ──
-- crm_orders.source gains the connector stores, so Salla / Zid / Shopify / ikas
-- COD orders go through the COD confirmation bot (lib/crm-qw/cod.ts createOrder).
DO $$
BEGIN
  IF to_regclass('public.crm_orders') IS NOT NULL THEN
    ALTER TABLE public.crm_orders DROP CONSTRAINT IF EXISTS crm_orders_source_check;
    ALTER TABLE public.crm_orders ADD CONSTRAINT crm_orders_source_check
      CHECK (source IN ('woocommerce', 'wix', 'api', 'manual', 'salla', 'zid', 'shopify', 'ikas'));
  END IF;
END $$;
