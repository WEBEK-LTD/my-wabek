-- 165: Warranties and maintenance contracts (roadmap #80): warranty records
-- per contact/product, periodic maintenance schedules, WhatsApp reminders
-- before expiry / due dates, and a public QR registration page. Idempotent.

CREATE TABLE IF NOT EXISTS public.warranty_registration_pages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  slug             text NOT NULL,
  title            text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  product_name     text NOT NULL CHECK (char_length(product_name) BETWEEN 1 AND 160),
  warranty_months  integer NOT NULL DEFAULT 12 CHECK (warranty_months BETWEEN 1 AND 240),
  ask_serial       boolean NOT NULL DEFAULT true,
  welcome_message  text,          -- sent on WhatsApp after registration (optional)
  instance_id      uuid REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  tag              text,          -- added to the new contact
  is_active        boolean NOT NULL DEFAULT true,
  registrations    integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS warranty_registration_pages_slug_key ON public.warranty_registration_pages (lower(slug));
CREATE INDEX IF NOT EXISTS idx_warranty_pages_user ON public.warranty_registration_pages (user_id);
CREATE INDEX IF NOT EXISTS idx_warranty_pages_instance ON public.warranty_registration_pages (instance_id);

CREATE TABLE IF NOT EXISTS public.warranties (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id          uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  product_name        text NOT NULL CHECK (char_length(product_name) BETWEEN 1 AND 160),
  serial_number       text,
  purchase_date       date,
  starts_on           date NOT NULL,
  expires_on          date NOT NULL,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  source              text NOT NULL DEFAULT 'dashboard' CHECK (source IN ('dashboard', 'qr', 'api')),
  registration_page_id uuid REFERENCES public.warranty_registration_pages(id) ON DELETE SET NULL,
  instance_id         uuid REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  remind_days_before  integer NOT NULL DEFAULT 30 CHECK (remind_days_before BETWEEN 0 AND 365), -- 0 = no reminder
  reminder_sent_at    timestamptz,
  notes               text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_on >= starts_on)
);
CREATE INDEX IF NOT EXISTS idx_warranties_user_expires ON public.warranties (user_id, expires_on);
CREATE INDEX IF NOT EXISTS idx_warranties_contact ON public.warranties (contact_id);
CREATE INDEX IF NOT EXISTS idx_warranties_page ON public.warranties (registration_page_id);
CREATE INDEX IF NOT EXISTS idx_warranties_instance ON public.warranties (instance_id);
CREATE INDEX IF NOT EXISTS idx_warranties_reminder_due
  ON public.warranties (expires_on) WHERE status = 'active' AND reminder_sent_at IS NULL AND remind_days_before > 0;

CREATE TABLE IF NOT EXISTS public.maintenance_plans (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id          uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  warranty_id         uuid REFERENCES public.warranties(id) ON DELETE SET NULL,
  instance_id         uuid REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  title               text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  interval_months     integer NOT NULL DEFAULT 6 CHECK (interval_months BETWEEN 1 AND 60),
  next_due_on         date NOT NULL,
  last_done_on        date,
  ends_on             date,          -- end of the maintenance contract (NULL = open-ended)
  remind_days_before  integer NOT NULL DEFAULT 7 CHECK (remind_days_before BETWEEN 0 AND 120),
  reminder_sent_for   date,          -- next_due_on the last reminder was sent for
  is_active           boolean NOT NULL DEFAULT true,
  notes               text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_maintenance_user_due ON public.maintenance_plans (user_id, next_due_on);
CREATE INDEX IF NOT EXISTS idx_maintenance_contact ON public.maintenance_plans (contact_id);
CREATE INDEX IF NOT EXISTS idx_maintenance_warranty ON public.maintenance_plans (warranty_id);
CREATE INDEX IF NOT EXISTS idx_maintenance_instance ON public.maintenance_plans (instance_id);
CREATE INDEX IF NOT EXISTS idx_maintenance_due_active ON public.maintenance_plans (next_due_on) WHERE is_active;

-- Reminder texts (per account; NULL = built-in text in the account's language).
ALTER TABLE public.helpdesk_settings ADD COLUMN IF NOT EXISTS warranty_reminder_text text;
ALTER TABLE public.helpdesk_settings ADD COLUMN IF NOT EXISTS maintenance_reminder_text text;

ALTER TABLE public.warranty_registration_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warranties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.maintenance_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.warranty_registration_pages, public.warranties, public.maintenance_plans FROM anon, authenticated;
GRANT ALL ON TABLE public.warranty_registration_pages, public.warranties, public.maintenance_plans TO service_role;
