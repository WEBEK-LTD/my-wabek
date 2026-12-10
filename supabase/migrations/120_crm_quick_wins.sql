-- CRM quick wins (roadmap #22 COD confirmation, #23 payment receipts,
-- #24 Click-to-WhatsApp ads attribution, #25 tracked wa.me links + QR,
-- #28 ROI per ad / source).
--
-- Additive and idempotent: every object uses IF NOT EXISTS, plan defaults are
-- only written where the new column is still NULL. All rows are scoped to the
-- account owner (user_id = users.id of the owner). The API uses the service
-- role; RLS is enabled with no policies for anon / authenticated, like the
-- other tenant tables since migration 026.

-- ── 1. Plan columns ─────────────────────────────────────────────────────────
-- Limits: -1 = unlimited, 0 = none (these columns are read by
-- lib/crm-qw/plan.ts only; checkPlanLimit's "0 = unlimited" rule does not apply).
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_cod_confirm      BOOLEAN;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_cod_orders_month   INTEGER;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_receipt_ai       BOOLEAN;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_receipt_scans_month INTEGER;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_ads_attribution  BOOLEAN;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_wa_links         BOOLEAN;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_wa_links           INTEGER;

-- Free: nothing · Starter: tracked links · Pro: everything (with monthly caps) · Business: unlimited.
UPDATE public.plans SET
  allow_cod_confirm       = COALESCE(allow_cod_confirm, CASE WHEN name ILIKE 'pro' OR name ILIKE 'business' THEN true ELSE false END),
  max_cod_orders_month    = COALESCE(max_cod_orders_month, CASE WHEN name ILIKE 'business' THEN -1 WHEN name ILIKE 'pro' THEN 2000 ELSE 0 END),
  allow_receipt_ai        = COALESCE(allow_receipt_ai, CASE WHEN name ILIKE 'pro' OR name ILIKE 'business' THEN true ELSE false END),
  max_receipt_scans_month = COALESCE(max_receipt_scans_month, CASE WHEN name ILIKE 'business' THEN 3000 WHEN name ILIKE 'pro' THEN 300 ELSE 0 END),
  allow_ads_attribution   = COALESCE(allow_ads_attribution, CASE WHEN name ILIKE 'pro' OR name ILIKE 'business' THEN true ELSE false END),
  allow_wa_links          = COALESCE(allow_wa_links, CASE WHEN name ILIKE 'free' THEN false ELSE true END),
  max_wa_links            = COALESCE(max_wa_links, CASE WHEN name ILIKE 'business' THEN -1 WHEN name ILIKE 'pro' THEN 100 WHEN name ILIKE 'starter' THEN 10 WHEN name ILIKE 'free' THEN 0 ELSE 10 END);

ALTER TABLE public.plans ALTER COLUMN allow_cod_confirm       SET DEFAULT false;
ALTER TABLE public.plans ALTER COLUMN max_cod_orders_month    SET DEFAULT 0;
ALTER TABLE public.plans ALTER COLUMN allow_receipt_ai        SET DEFAULT false;
ALTER TABLE public.plans ALTER COLUMN max_receipt_scans_month SET DEFAULT 0;
ALTER TABLE public.plans ALTER COLUMN allow_ads_attribution   SET DEFAULT false;
ALTER TABLE public.plans ALTER COLUMN allow_wa_links          SET DEFAULT false;
ALTER TABLE public.plans ALTER COLUMN max_wa_links            SET DEFAULT 0;

-- ── 2. Per-account settings ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_qw_settings (
  user_id                  uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  cod                      jsonb NOT NULL DEFAULT '{}'::jsonb,   -- see lib/crm-qw/settings.ts CodSettings
  receipts                 jsonb NOT NULL DEFAULT '{}'::jsonb,   -- ReceiptSettings
  ads                      jsonb NOT NULL DEFAULT '{}'::jsonb,   -- AdsSettings (non-secret)
  woo_store_url            text,
  woo_consumer_key         text,
  woo_consumer_secret_enc  text,                                 -- lib/secret-box.ts
  meta_ads_token_enc       text,                                 -- lib/secret-box.ts
  meta_ad_account_id       text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);

-- ── 3. Orders (COD confirmation + payment matching + ROI revenue) ───────────
CREATE TABLE IF NOT EXISTS public.crm_orders (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  source             text NOT NULL DEFAULT 'api' CHECK (source IN ('woocommerce','wix','api','manual')),
  external_id        text,
  order_number       text,
  contact_id         uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  instance_id        uuid REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  customer_name      text,
  phone              text NOT NULL,
  currency           text,
  total              numeric(14,2) NOT NULL DEFAULT 0,
  items              jsonb NOT NULL DEFAULT '[]'::jsonb,
  shipping_address   text,
  payment_method     text NOT NULL DEFAULT 'cod',      -- cod | transfer | other
  payment_status     text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','paid','refunded')),
  paid_at            timestamptz,
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN (
                       'pending','awaiting_reply','reschedule_requested','confirmed','rescheduled',
                       'cancelled','no_answer','flagged','failed','not_required')),
  risk_score         integer NOT NULL DEFAULT 0,
  risk_reasons       text[] NOT NULL DEFAULT '{}',
  language           text,
  sent_at            timestamptz,
  wa_message_id      text,
  reminder_sent_at   timestamptz,
  replied_at         timestamptz,
  reply_text         text,
  rescheduled_to     text,
  status_reason      text,
  send_error         text,
  store_sync_status  text NOT NULL DEFAULT 'none' CHECK (store_sync_status IN ('none','pending','synced','failed','unsupported')),
  store_sync_error   text,
  store_sync_attempts integer NOT NULL DEFAULT 0,
  store_synced_at    timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_orders_external_key ON public.crm_orders (user_id, source, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_orders_user_created_idx ON public.crm_orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS crm_orders_user_phone_idx   ON public.crm_orders (user_id, phone);
CREATE INDEX IF NOT EXISTS crm_orders_contact_idx      ON public.crm_orders (contact_id);
CREATE INDEX IF NOT EXISTS crm_orders_instance_idx     ON public.crm_orders (instance_id);
CREATE INDEX IF NOT EXISTS crm_orders_awaiting_idx     ON public.crm_orders (status, sent_at) WHERE status IN ('awaiting_reply','reschedule_requested');
CREATE INDEX IF NOT EXISTS crm_orders_sync_idx         ON public.crm_orders (store_sync_status) WHERE store_sync_status IN ('pending','failed');

-- Numbers the merchant never wants to ship to (fake-order protection).
CREATE TABLE IF NOT EXISTS public.crm_phone_blocklist (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  phone       text NOT NULL,
  reason      text,
  created_by  uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_phone_blocklist_key ON public.crm_phone_blocklist (user_id, phone);
CREATE INDEX IF NOT EXISTS crm_phone_blocklist_created_by_idx ON public.crm_phone_blocklist (created_by);

-- ── 4. Payment receipts read by AI ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_payment_receipts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id        uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  instance_id       uuid REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  message_id        uuid,                         -- messages.id of the inbound image
  phone             text,
  media_url         text NOT NULL,
  media_mime_type   text,
  status            text NOT NULL DEFAULT 'queued' CHECK (status IN (
                      'queued','processing','auto_matched','needs_review','approved','rejected','unreadable','failed')),
  extracted         jsonb NOT NULL DEFAULT '{}'::jsonb,
  amount            numeric(14,2),
  currency          text,
  paid_at           timestamptz,
  sender_name       text,
  reference         text,
  provider          text,
  extraction_confidence numeric(4,3),
  match_confidence  numeric(4,3),
  matched_order_id  uuid REFERENCES public.crm_orders(id) ON DELETE SET NULL,
  candidates        jsonb NOT NULL DEFAULT '[]'::jsonb,
  ai_model          text,
  attempts          integer NOT NULL DEFAULT 0,
  error             text,
  auto_replied      boolean NOT NULL DEFAULT false,
  reviewed_by       uuid REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at       timestamptz,
  review_note       text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_payment_receipts_message_key ON public.crm_payment_receipts (message_id) WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_payment_receipts_user_idx     ON public.crm_payment_receipts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS crm_payment_receipts_queue_idx    ON public.crm_payment_receipts (status, created_at) WHERE status IN ('queued','processing');
CREATE INDEX IF NOT EXISTS crm_payment_receipts_contact_idx  ON public.crm_payment_receipts (contact_id);
CREATE INDEX IF NOT EXISTS crm_payment_receipts_instance_idx ON public.crm_payment_receipts (instance_id);
CREATE INDEX IF NOT EXISTS crm_payment_receipts_order_idx    ON public.crm_payment_receipts (matched_order_id);
CREATE INDEX IF NOT EXISTS crm_payment_receipts_reviewer_idx ON public.crm_payment_receipts (reviewed_by);

-- ── 5. Tracked wa.me links (+ QR) ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_wa_links (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instance_id    uuid REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  phone          text NOT NULL,                 -- digits of the business number the link opens
  code           text NOT NULL,                 -- /w/<code> and the "ref <code>" tag in the text
  name           text NOT NULL,
  channel        text NOT NULL DEFAULT 'other' CHECK (channel IN ('ad','post','branch','salesperson','print','other')),
  source_label   text,
  prefilled_text text,
  is_active      boolean NOT NULL DEFAULT true,
  clicks         integer NOT NULL DEFAULT 0,
  created_by     uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_wa_links_code_key ON public.crm_wa_links (code);
CREATE INDEX IF NOT EXISTS crm_wa_links_user_idx       ON public.crm_wa_links (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS crm_wa_links_instance_idx   ON public.crm_wa_links (instance_id);
CREATE INDEX IF NOT EXISTS crm_wa_links_created_by_idx ON public.crm_wa_links (created_by);

CREATE TABLE IF NOT EXISTS public.crm_wa_link_clicks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id     uuid NOT NULL REFERENCES public.crm_wa_links(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  country     text,
  device      text,
  referer_host text,
  ip_hash     text,
  clicked_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_wa_link_clicks_link_idx ON public.crm_wa_link_clicks (link_id, clicked_at DESC);
CREATE INDEX IF NOT EXISTS crm_wa_link_clicks_user_idx ON public.crm_wa_link_clicks (user_id, clicked_at DESC);

-- Atomic click counter.
CREATE OR REPLACE FUNCTION public.crm_wa_link_click(p_link uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.crm_wa_links SET clicks = clicks + 1 WHERE id = p_link
$$;
REVOKE ALL ON FUNCTION public.crm_wa_link_click(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_wa_link_click(uuid) TO service_role;

-- ── 6. Attribution (Click-to-WhatsApp ads + tracked links) ──────────────────
CREATE TABLE IF NOT EXISTS public.crm_attributions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id    uuid REFERENCES public.contacts(id) ON DELETE CASCADE,
  instance_id   uuid REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  wa_message_id text,
  kind          text NOT NULL CHECK (kind IN ('ctwa_ad','wa_link')),
  first_touch   boolean NOT NULL DEFAULT false,
  -- Cloud API `referral` object
  source_type   text,                 -- ad | post
  source_id     text,                 -- ad id
  source_url    text,
  headline      text,
  body          text,
  media_type    text,
  media_url     text,
  ctwa_clid     text,
  -- tracked link
  link_id       uuid REFERENCES public.crm_wa_links(id) ON DELETE SET NULL,
  channel       text,
  source_label  text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_attributions_first_touch_key ON public.crm_attributions (user_id, contact_id) WHERE first_touch;
CREATE UNIQUE INDEX IF NOT EXISTS crm_attributions_message_key ON public.crm_attributions (user_id, wa_message_id) WHERE wa_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_attributions_user_idx     ON public.crm_attributions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS crm_attributions_contact_idx  ON public.crm_attributions (contact_id);
CREATE INDEX IF NOT EXISTS crm_attributions_instance_idx ON public.crm_attributions (instance_id);
CREATE INDEX IF NOT EXISTS crm_attributions_link_idx     ON public.crm_attributions (link_id);
CREATE INDEX IF NOT EXISTS crm_attributions_ad_idx       ON public.crm_attributions (user_id, source_id) WHERE source_id IS NOT NULL;

-- ── 7. Ads catalogue + spend (ROI) ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_ads (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  ad_id          text NOT NULL,
  ad_name        text,
  campaign_id    text,
  campaign_name  text,
  adset_name     text,
  synced_at      timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_ads_key ON public.crm_ads (user_id, ad_id);

-- Spend per source and period. source_key: 'ad:<ad id>' | 'link:<link uuid>' | 'campaign:<campaign id>'.
CREATE TABLE IF NOT EXISTS public.crm_ad_costs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  source_key    text NOT NULL,
  period_start  date NOT NULL,
  period_end    date NOT NULL,
  amount        numeric(14,2) NOT NULL CHECK (amount >= 0),
  currency      text,
  origin        text NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','meta_api')),
  note          text,
  created_by    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start)
);
CREATE INDEX IF NOT EXISTS crm_ad_costs_user_idx       ON public.crm_ad_costs (user_id, source_key, period_start);
CREATE INDEX IF NOT EXISTS crm_ad_costs_created_by_idx ON public.crm_ad_costs (created_by);
CREATE UNIQUE INDEX IF NOT EXISTS crm_ad_costs_meta_key ON public.crm_ad_costs (user_id, source_key, period_start, period_end) WHERE origin = 'meta_api';

-- ── 8. Audit trail (orders, receipts, links, costs) ─────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_qw_audit (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  entity      text NOT NULL,           -- order | receipt | link | cost | settings
  entity_id   uuid,
  action      text NOT NULL,
  actor_type  text NOT NULL DEFAULT 'system' CHECK (actor_type IN ('system','customer','user','api','store')),
  actor_id    uuid,
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_qw_audit_entity_idx ON public.crm_qw_audit (entity_id, created_at);
CREATE INDEX IF NOT EXISTS crm_qw_audit_user_idx   ON public.crm_qw_audit (user_id, created_at DESC);

-- ── 9. RLS: service role only ───────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_qw_settings','crm_orders','crm_phone_blocklist','crm_payment_receipts',
                           'crm_wa_links','crm_wa_link_clicks','crm_attributions','crm_ads','crm_ad_costs','crm_qw_audit']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
