-- 234: CRM — product recommendation from a customer photo (roadmap #92).
--
--  * crm_photo_requests — a picture a customer sent on WhatsApp, queued by
--    the inbound hook (lib/insights/photo-inbound.ts) when the account has
--    photo recommendations on, read by a vision model (description +
--    attributes) and matched against the commerce catalog (text / attribute
--    similarity: the database has no pgvector). Matches are suggested to the
--    agent, or sent back automatically as product cards (settings 233).
--    attempts > 0 = one vision call counted against max_photo_reco_month.
--
-- RLS on, no policies (service role only). Additive and idempotent.

CREATE TABLE IF NOT EXISTS public.crm_photo_requests (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id      uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  instance_id     uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  message_id      uuid,                      -- messages.id of the picture (no FK: messages may be pruned)
  phone           text        NOT NULL,
  media_url       text        NOT NULL,
  media_mime_type text,
  source          text        NOT NULL DEFAULT 'whatsapp' CHECK (source IN ('whatsapp', 'dashboard', 'api')),
  mode            text        NOT NULL DEFAULT 'suggest' CHECK (mode IN ('suggest', 'auto')),
  status          text        NOT NULL DEFAULT 'queued'
                  CHECK (status IN ('queued', 'processing', 'matched', 'no_match', 'not_product', 'failed', 'quota')),
  description     text,
  attributes      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  -- [{ product_id, score, reasons: [] }] best first
  matches         jsonb       NOT NULL DEFAULT '[]'::jsonb,
  replied_at      timestamptz,
  reply_error     text,
  ai_model        text,
  error           text,
  attempts        smallint    NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_photo_requests_user ON public.crm_photo_requests (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_photo_requests_queue ON public.crm_photo_requests (status, created_at) WHERE status IN ('queued', 'processing');
CREATE INDEX IF NOT EXISTS idx_crm_photo_requests_contact ON public.crm_photo_requests (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_photo_requests_instance ON public.crm_photo_requests (instance_id) WHERE instance_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_photo_requests_message ON public.crm_photo_requests (message_id) WHERE message_id IS NOT NULL;

ALTER TABLE public.crm_photo_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.crm_photo_requests FROM anon, authenticated;
GRANT ALL ON TABLE public.crm_photo_requests TO service_role;
