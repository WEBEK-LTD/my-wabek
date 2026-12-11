-- 163: Contracts and e-signature (roadmap #78). Templates with {{variables}},
-- a signing link sent on WhatsApp, OTP to the signer's WhatsApp number, a
-- signed PDF with an audit trail stored in the private crm-files bucket and
-- on the contact (contact_files, 164). Idempotent.

CREATE TABLE IF NOT EXISTS public.contract_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  body        text NOT NULL DEFAULT '',
  language    text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'fr', 'tr')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contract_templates_user ON public.contract_templates (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.contracts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  template_id       uuid REFERENCES public.contract_templates(id) ON DELETE SET NULL,
  contact_id        uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  instance_id       uuid REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  title             text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  body              text NOT NULL,             -- rendered text the signer sees (frozen at send time)
  variables         jsonb NOT NULL DEFAULT '{}'::jsonb,
  language          text NOT NULL DEFAULT 'en',
  status            text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'viewed', 'signed', 'declined', 'expired', 'void')),
  signer_name       text,
  signer_phone      text NOT NULL,
  token_hash        text,                      -- SHA-256 of the signing link token
  body_hash         text,                      -- SHA-256 of body at send time
  otp_hash          text,
  otp_expires_at    timestamptz,
  otp_attempts      smallint NOT NULL DEFAULT 0,
  otp_verified_at   timestamptz,
  signature_method  text CHECK (signature_method IN ('draw', 'type')),
  typed_signature   text,
  signed_at         timestamptz,
  signer_ip         text,
  signer_user_agent text,
  signed_pdf_path   text,                      -- crm-files bucket
  signed_pdf_hash   text,
  expires_at        timestamptz,
  sent_at           timestamptz,
  viewed_at         timestamptz,
  declined_reason   text,
  created_by        uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS contracts_token_hash_key ON public.contracts (token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contracts_user ON public.contracts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contracts_contact ON public.contracts (contact_id);
CREATE INDEX IF NOT EXISTS idx_contracts_template ON public.contracts (template_id);
CREATE INDEX IF NOT EXISTS idx_contracts_instance ON public.contracts (instance_id);
CREATE INDEX IF NOT EXISTS idx_contracts_created_by ON public.contracts (created_by);

-- Audit trail (append-only from the API).
CREATE TABLE IF NOT EXISTS public.contract_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id  uuid NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  type         text NOT NULL CHECK (type IN ('created', 'sent', 'viewed', 'otp_sent', 'otp_failed', 'otp_verified', 'signed', 'declined', 'voided', 'expired', 'downloaded')),
  ip           text,
  user_agent   text,
  data         jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contract_events_contract ON public.contract_events (contract_id, created_at);
CREATE INDEX IF NOT EXISTS idx_contract_events_user ON public.contract_events (user_id);

ALTER TABLE public.contract_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contract_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.contract_templates, public.contracts, public.contract_events FROM anon, authenticated;
GRANT ALL ON TABLE public.contract_templates, public.contracts, public.contract_events TO service_role;
