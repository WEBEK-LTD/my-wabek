-- 212: WhatsApp Flows (#27) — booking and quote-request Flows built from the
-- account's data, published on the number's WhatsApp Business Account (Cloud API
-- only), sent to contacts, and their nfm_reply answers mapped back to
-- appointments / deals. Additive and idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS public.wa_flows (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instance_id        uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  kind               text        NOT NULL CHECK (kind IN ('booking', 'quote')),
  name               text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  language           text        NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'fr', 'tr')),
  -- Builder settings: booking { service_ids[], days_ahead, staff_choice } ·
  -- quote { pipeline_id, stage_id, fields[] , products[] }
  settings           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  -- Generated Flow JSON (last built version) and Meta's ids.
  flow_json          jsonb,
  meta_flow_id       text,
  -- draft (local only) · uploaded (on Meta, DRAFT there) · published · deprecated · error
  status             text        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'uploaded', 'published', 'deprecated', 'error')),
  validation_errors  jsonb       NOT NULL DEFAULT '[]'::jsonb,
  -- Message that carries the flow button.
  header_text        text        CHECK (header_text IS NULL OR char_length(header_text) <= 60),
  body_text          text        CHECK (body_text IS NULL OR char_length(body_text) <= 1024),
  cta_text           text        CHECK (cta_text IS NULL OR char_length(cta_text) <= 30),
  sends_count        integer     NOT NULL DEFAULT 0,
  responses_count    integer     NOT NULL DEFAULT 0,
  published_at       timestamptz,
  created_by         uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_wa_flows_user ON public.wa_flows (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_flows_instance ON public.wa_flows (instance_id) WHERE instance_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_flows_created_by ON public.wa_flows (created_by) WHERE created_by IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_flows_meta ON public.wa_flows (meta_flow_id) WHERE meta_flow_id IS NOT NULL;

-- One row per Flow message sent; flow_token ties the nfm_reply back to it.
CREATE TABLE IF NOT EXISTS public.wa_flow_sends (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  flow_id            uuid        NOT NULL REFERENCES public.wa_flows(id) ON DELETE CASCADE,
  instance_id        uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  contact_id         uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  phone              text        NOT NULL CHECK (phone ~ '^[0-9]{6,20}$'),
  flow_token         text        NOT NULL UNIQUE CHECK (flow_token ~ '^[A-Za-z0-9_-]{16,80}$'),
  wa_message_id      text,
  status             text        NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'failed', 'responded')),
  error              text,
  response           jsonb,
  -- What the answer created: { appointment_id } · { deal_id } · { error }
  result             jsonb       NOT NULL DEFAULT '{}'::jsonb,
  sent_by            uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  responded_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_wa_flow_sends_flow ON public.wa_flow_sends (flow_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_flow_sends_user ON public.wa_flow_sends (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_flow_sends_contact ON public.wa_flow_sends (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_flow_sends_instance ON public.wa_flow_sends (instance_id) WHERE instance_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_flow_sends_sent_by ON public.wa_flow_sends (sent_by) WHERE sent_by IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_flows', 'wa_flow_sends'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
