-- 300: Shop tablet / kiosk mode (roadmap #117). Additive, idempotent.
--
-- kiosk_devices      one row per tablet: paired with a short code, then it
--                    authenticates with a random device token (stored hashed).
--                    Modes reuse existing areas: queue check-in
--                    (queue_lines), loyalty sign-up (loyalty_accounts),
--                    feedback (helpdesk_surveys) and catalog
--                    (commerce_products).
-- kiosk_submissions  every form a customer submits on a tablet. client_id
--                    is generated on the tablet, so a submission replayed from
--                    the offline queue is stored (and acted on) once.

CREATE TABLE IF NOT EXISTS public.kiosk_devices (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name              text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  branch_id         uuid,           -- branches (crm/insights-b2b) when that lands; no FK on purpose
  branch_label      text CHECK (branch_label IS NULL OR char_length(branch_label) <= 80),
  modes             text[] NOT NULL DEFAULT ARRAY['checkin','loyalty','feedback','catalog']::text[],
  queue_line_id     uuid REFERENCES public.queue_lines(id) ON DELETE SET NULL,
  instance_id       uuid REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  -- Look and behaviour: { brand_color, logo_url, welcome, idle_seconds,
  -- consent_text, signup_points, catalog_category, send_template }
  settings          jsonb NOT NULL DEFAULT '{}'::jsonb,
  exit_pin_hash     text,           -- scrypt hash of the staff PIN that leaves kiosk mode
  pair_code         text,           -- 6 digits, valid until pair_expires_at
  pair_expires_at   timestamptz,
  token_hash        text,           -- sha256 of the device token (NULL = not paired)
  paired_at         timestamptz,
  last_seen_at      timestamptz,
  app_version       text,
  is_active         boolean NOT NULL DEFAULT true,
  created_by        uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (modes <@ ARRAY['checkin','loyalty','feedback','catalog']::text[])
);
CREATE INDEX IF NOT EXISTS idx_kiosk_devices_user ON public.kiosk_devices (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_kiosk_devices_line ON public.kiosk_devices (queue_line_id);
CREATE INDEX IF NOT EXISTS idx_kiosk_devices_instance ON public.kiosk_devices (instance_id);
CREATE INDEX IF NOT EXISTS idx_kiosk_devices_created_by ON public.kiosk_devices (created_by);
CREATE UNIQUE INDEX IF NOT EXISTS kiosk_devices_token_key ON public.kiosk_devices (token_hash) WHERE token_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS kiosk_devices_pair_code_key ON public.kiosk_devices (pair_code) WHERE pair_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.kiosk_submissions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  device_id         uuid NOT NULL REFERENCES public.kiosk_devices(id) ON DELETE CASCADE,
  client_id         text NOT NULL CHECK (char_length(client_id) BETWEEN 8 AND 64),
  mode              text NOT NULL CHECK (mode IN ('checkin','loyalty','feedback','catalog')),
  status            text NOT NULL DEFAULT 'done' CHECK (status IN ('done','failed')),
  contact_id        uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  phone             text,
  name              text,
  consent           boolean NOT NULL DEFAULT false,
  consent_text      text,           -- exact text the customer accepted
  score             smallint CHECK (score IS NULL OR score BETWEEN 1 AND 5),
  comment           text,
  product_id        uuid REFERENCES public.commerce_products(id) ON DELETE SET NULL,
  queue_ticket_id   uuid REFERENCES public.queue_tickets(id) ON DELETE SET NULL,
  survey_id         uuid REFERENCES public.helpdesk_surveys(id) ON DELETE SET NULL,
  result            jsonb NOT NULL DEFAULT '{}'::jsonb,
  error             text,
  client_created_at timestamptz,    -- when the customer pressed submit (may be offline)
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (device_id, client_id)
);
CREATE INDEX IF NOT EXISTS idx_kiosk_sub_user ON public.kiosk_submissions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_kiosk_sub_device ON public.kiosk_submissions (device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_kiosk_sub_contact ON public.kiosk_submissions (contact_id);
CREATE INDEX IF NOT EXISTS idx_kiosk_sub_product ON public.kiosk_submissions (product_id);
CREATE INDEX IF NOT EXISTS idx_kiosk_sub_ticket ON public.kiosk_submissions (queue_ticket_id);
CREATE INDEX IF NOT EXISTS idx_kiosk_sub_survey ON public.kiosk_submissions (survey_id);

-- Kiosk feedback is stored as a CSAT answer so it shows on the existing CSAT
-- dashboard: allow trigger/channel 'kiosk' and an anonymous answer (no phone).
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
           WHERE conrelid = 'public.helpdesk_surveys'::regclass AND contype = 'c'
             AND (pg_get_constraintdef(oid) LIKE '%trigger%' OR pg_get_constraintdef(oid) LIKE '%channel%')
             AND pg_get_constraintdef(oid) NOT LIKE '%kiosk%'
  LOOP
    EXECUTE format('ALTER TABLE public.helpdesk_surveys DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.helpdesk_surveys'::regclass AND conname = 'helpdesk_surveys_trigger_kiosk_check') THEN
    ALTER TABLE public.helpdesk_surveys ADD CONSTRAINT helpdesk_surveys_trigger_kiosk_check CHECK (trigger IN ('ticket', 'conversation', 'manual', 'kiosk'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.helpdesk_surveys'::regclass AND conname = 'helpdesk_surveys_channel_kiosk_check') THEN
    ALTER TABLE public.helpdesk_surveys ADD CONSTRAINT helpdesk_surveys_channel_kiosk_check CHECK (channel IN ('cloud_api', 'wa_web', 'kiosk'));
  END IF;
END $$;
ALTER TABLE public.helpdesk_surveys ALTER COLUMN phone DROP NOT NULL;

ALTER TABLE public.kiosk_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kiosk_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.kiosk_devices, public.kiosk_submissions FROM anon, authenticated;
GRANT ALL ON TABLE public.kiosk_devices, public.kiosk_submissions TO service_role;
