-- 170: CRM scheduling — appointments, booking, deposits, waitlist, queue, events
-- (roadmap #37 #38 #74 #75 #76 #77 #108-lite). Additive and idempotent: safe to re-run.
--
-- Every row belongs to the account owner (user_id = owner id). All tables are
-- server-only (RLS on, no anon/authenticated grants) like 026/030/042: the app
-- reads and writes them with the service role behind requireMemberAccess /
-- the public booking endpoints.
--
-- The application tolerates this migration not being applied yet: the CRM
-- scheduling pages show a "not set up yet" state and the WhatsApp reply hook
-- does nothing.

-- btree_gist: uuid equality inside the no-double-booking exclusion constraint.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

-- ── Plan gating ───────────────────────────────────────────────────────────────
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_appointments         boolean DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_booking_deposits     boolean DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_queue                boolean DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_events               boolean DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_google_calendar_sync boolean DEFAULT false;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_booking_staff          integer DEFAULT 0;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_queue_lines            integer DEFAULT 0;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_events_month           integer DEFAULT 0;

-- Free / Starter: none. Pro: everything with caps. Business: unlimited (-1).
UPDATE public.plans SET allow_appointments = false, allow_booking_deposits = false, allow_queue = false,
  allow_events = false, allow_google_calendar_sync = false, max_booking_staff = 0, max_queue_lines = 0, max_events_month = 0
WHERE name ILIKE 'free' OR name ILIKE 'starter';
UPDATE public.plans SET allow_appointments = true, allow_booking_deposits = true, allow_queue = true,
  allow_events = true, allow_google_calendar_sync = true, max_booking_staff = 5, max_queue_lines = 3, max_events_month = 10
WHERE name ILIKE 'pro';
UPDATE public.plans SET allow_appointments = true, allow_booking_deposits = true, allow_queue = true,
  allow_events = true, allow_google_calendar_sync = true, max_booking_staff = -1, max_queue_lines = -1, max_events_month = -1
WHERE name ILIKE 'business';

-- ── Account booking settings ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.appointment_settings (
  user_id               uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  slug                  text        UNIQUE,
  booking_enabled       boolean     NOT NULL DEFAULT true,
  business_name         text,
  logo_url              text,
  brand_color           text        DEFAULT '#12B5BE',
  intro                 text,
  address               text,
  timezone              text        NOT NULL DEFAULT 'UTC',
  currency              text        NOT NULL DEFAULT 'USD',
  slot_interval_min     integer     NOT NULL DEFAULT 15 CHECK (slot_interval_min BETWEEN 5 AND 240),
  min_notice_min        integer     NOT NULL DEFAULT 60 CHECK (min_notice_min >= 0),
  max_advance_days      integer     NOT NULL DEFAULT 60 CHECK (max_advance_days BETWEEN 1 AND 365),
  instance_id           uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  wa_booking_enabled    boolean     NOT NULL DEFAULT true,
  wa_keywords           text[]      NOT NULL DEFAULT ARRAY['book','booking','appointment','حجز','موعد','rdv','réserver','randevu']::text[],
  reminder_offsets_min  integer[]   NOT NULL DEFAULT ARRAY[1440,120]::integer[],
  reminder_ask_confirm  boolean     NOT NULL DEFAULT true,
  allow_customer_cancel boolean     NOT NULL DEFAULT true,
  cancel_notice_min     integer     NOT NULL DEFAULT 120,
  deposit_required      boolean     NOT NULL DEFAULT false,
  deposit_type          text        NOT NULL DEFAULT 'fixed' CHECK (deposit_type IN ('fixed','percent')),
  deposit_value         numeric(12,2) NOT NULL DEFAULT 0,
  hold_minutes          integer     NOT NULL DEFAULT 30 CHECK (hold_minutes BETWEEN 5 AND 1440),
  stripe_secret_key     text,       -- encrypted (lib/secret-box.ts), write-only
  stripe_webhook_secret text,       -- encrypted, write-only
  stripe_webhook_token  text        UNIQUE,
  stripe_key_last4      text,
  no_show_protection    boolean     NOT NULL DEFAULT true,
  no_show_threshold     integer     NOT NULL DEFAULT 60 CHECK (no_show_threshold BETWEEN 1 AND 100),
  no_show_action        text        NOT NULL DEFAULT 'confirm' CHECK (no_show_action IN ('confirm','deposit')),
  waitlist_enabled      boolean     NOT NULL DEFAULT true,
  waitlist_offer_minutes integer    NOT NULL DEFAULT 30 CHECK (waitlist_offer_minutes BETWEEN 5 AND 1440),
  message_language      text        CHECK (message_language IS NULL OR message_language IN ('en','ar','fr','tr')), -- null = owner's language
  -- Approved Meta template used outside the 24 h window (Cloud API numbers):
  -- body {{1}} customer name, {{2}} service, {{3}} date and time.
  wa_template_name      text,
  wa_template_lang      text        DEFAULT 'en',
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_appt_settings_instance ON public.appointment_settings (instance_id);

-- ── Staff ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.appointment_staff (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  member_user_id        uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  name                  text        NOT NULL,
  email                 text,
  phone                 text,
  color                 text        NOT NULL DEFAULT '#12B5BE',
  is_active             boolean     NOT NULL DEFAULT true,
  -- {"mon":[{"start":"09:00","end":"17:00"}], "tue": [...], ...}; missing day = closed
  working_hours         jsonb       NOT NULL DEFAULT '{"mon":[{"start":"09:00","end":"17:00"}],"tue":[{"start":"09:00","end":"17:00"}],"wed":[{"start":"09:00","end":"17:00"}],"thu":[{"start":"09:00","end":"17:00"}],"fri":[{"start":"09:00","end":"17:00"}]}'::jsonb,
  sort_order            integer     NOT NULL DEFAULT 0,
  google_refresh_token  text,       -- encrypted
  google_email          text,
  google_calendar_id    text        DEFAULT 'primary',
  google_synced_at      timestamptz,
  google_sync_error     text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_appt_staff_user ON public.appointment_staff (user_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_appt_staff_member ON public.appointment_staff (member_user_id);

-- ── Services ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.appointment_services (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name                  text        NOT NULL,
  description           text,
  duration_min          integer     NOT NULL DEFAULT 30 CHECK (duration_min BETWEEN 5 AND 1440),
  price                 numeric(12,2) NOT NULL DEFAULT 0,
  buffer_before_min     integer     NOT NULL DEFAULT 0,
  buffer_after_min      integer     NOT NULL DEFAULT 0,
  color                 text        NOT NULL DEFAULT '#12B5BE',
  deposit_override      numeric(12,2),           -- null = account setting
  is_public             boolean     NOT NULL DEFAULT true,
  is_active             boolean     NOT NULL DEFAULT true,
  sort_order            integer     NOT NULL DEFAULT 0,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_appt_services_user ON public.appointment_services (user_id, sort_order);

CREATE TABLE IF NOT EXISTS public.appointment_service_staff (
  service_id            uuid        NOT NULL REFERENCES public.appointment_services(id) ON DELETE CASCADE,
  staff_id              uuid        NOT NULL REFERENCES public.appointment_staff(id) ON DELETE CASCADE,
  user_id               uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  PRIMARY KEY (service_id, staff_id)
);
CREATE INDEX IF NOT EXISTS idx_appt_service_staff_staff ON public.appointment_service_staff (staff_id);
CREATE INDEX IF NOT EXISTS idx_appt_service_staff_user ON public.appointment_service_staff (user_id);

-- ── Time off (manual, or busy blocks pulled from Google Calendar) ─────────────
CREATE TABLE IF NOT EXISTS public.appointment_time_off (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  staff_id              uuid        REFERENCES public.appointment_staff(id) ON DELETE CASCADE, -- null = whole business
  starts_at             timestamptz NOT NULL,
  ends_at               timestamptz NOT NULL,
  reason                text,
  source                text        NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','google')),
  external_id           text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_appt_time_off_user ON public.appointment_time_off (user_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_appt_time_off_staff ON public.appointment_time_off (staff_id, starts_at);

-- ── Appointments ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.appointments (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  service_id            uuid        REFERENCES public.appointment_services(id) ON DELETE SET NULL,
  staff_id              uuid        REFERENCES public.appointment_staff(id) ON DELETE SET NULL,
  contact_id            uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  customer_name         text,
  customer_phone        text,
  customer_email        text,
  starts_at             timestamptz NOT NULL,
  ends_at               timestamptz NOT NULL,
  status                text        NOT NULL DEFAULT 'confirmed'
                        CHECK (status IN ('pending_payment','pending','confirmed','completed','cancelled','no_show')),
  source                text        NOT NULL DEFAULT 'dashboard'
                        CHECK (source IN ('dashboard','public','whatsapp','api','waitlist')),
  notes                 text,
  price                 numeric(12,2) NOT NULL DEFAULT 0,
  currency              text        NOT NULL DEFAULT 'USD',
  deposit_amount        numeric(12,2) NOT NULL DEFAULT 0,
  deposit_status        text        NOT NULL DEFAULT 'none'
                        CHECK (deposit_status IN ('none','pending','paid','expired','refunded')),
  payment_id            uuid,
  hold_expires_at       timestamptz,
  customer_confirmed_at timestamptz,
  reminders_sent        integer[]   NOT NULL DEFAULT ARRAY[]::integer[],
  risk_score            integer     NOT NULL DEFAULT 0,
  cancelled_at          timestamptz,
  cancel_reason         text,
  manage_token          text        NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  google_event_id       text,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_appointments_user_start ON public.appointments (user_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_appointments_staff_start ON public.appointments (staff_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_appointments_service ON public.appointments (service_id);
CREATE INDEX IF NOT EXISTS idx_appointments_contact ON public.appointments (contact_id);
CREATE INDEX IF NOT EXISTS idx_appointments_phone ON public.appointments (user_id, customer_phone);
CREATE INDEX IF NOT EXISTS idx_appointments_hold ON public.appointments (hold_expires_at) WHERE status = 'pending_payment';
CREATE INDEX IF NOT EXISTS idx_appointments_upcoming ON public.appointments (starts_at) WHERE status IN ('pending','confirmed');

-- No double booking of one staff member (active appointments only).
DO $$ BEGIN
  ALTER TABLE public.appointments ADD CONSTRAINT appointments_no_overlap
    EXCLUDE USING gist (staff_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
    WHERE (staff_id IS NOT NULL AND status IN ('pending_payment','pending','confirmed'));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL; END $$;

-- ── Payments (deposits, paid event tickets) ───────────────────────────────────
CREATE TABLE IF NOT EXISTS public.appointment_payments (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind                  text        NOT NULL CHECK (kind IN ('deposit','event_ticket')),
  ref_id                uuid        NOT NULL,   -- appointments.id or event_registrations.id
  provider              text        NOT NULL DEFAULT 'stripe',
  external_id           text,
  url                   text,
  amount                numeric(12,2) NOT NULL,
  currency              text        NOT NULL,
  status                text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','expired','failed','refunded')),
  paid_at               timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_appt_payments_user ON public.appointment_payments (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_appt_payments_ref ON public.appointment_payments (ref_id);
CREATE INDEX IF NOT EXISTS idx_appt_payments_external ON public.appointment_payments (external_id);

-- ── Waitlist ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.appointment_waitlist (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  service_id            uuid        REFERENCES public.appointment_services(id) ON DELETE CASCADE,
  staff_id              uuid        REFERENCES public.appointment_staff(id) ON DELETE SET NULL,
  contact_id            uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  customer_name         text,
  customer_phone        text        NOT NULL,
  preferred_date        date,
  notes                 text,
  status                text        NOT NULL DEFAULT 'waiting'
                        CHECK (status IN ('waiting','offered','booked','expired','removed')),
  offer_starts_at       timestamptz,
  offer_staff_id        uuid        REFERENCES public.appointment_staff(id) ON DELETE SET NULL,
  offer_expires_at      timestamptz,
  offers_count          integer     NOT NULL DEFAULT 0,
  appointment_id        uuid        REFERENCES public.appointments(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_appt_waitlist_user ON public.appointment_waitlist (user_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_appt_waitlist_service ON public.appointment_waitlist (service_id);
CREATE INDEX IF NOT EXISTS idx_appt_waitlist_staff ON public.appointment_waitlist (staff_id);
CREATE INDEX IF NOT EXISTS idx_appt_waitlist_offer_staff ON public.appointment_waitlist (offer_staff_id);
CREATE INDEX IF NOT EXISTS idx_appt_waitlist_contact ON public.appointment_waitlist (contact_id);
CREATE INDEX IF NOT EXISTS idx_appt_waitlist_appt ON public.appointment_waitlist (appointment_id);
CREATE INDEX IF NOT EXISTS idx_appt_waitlist_offer_due ON public.appointment_waitlist (offer_expires_at) WHERE status = 'offered';

-- ── WhatsApp conversation state (booking menu, reminder replies, offers) ─────
CREATE TABLE IF NOT EXISTS public.appointment_wa_sessions (
  user_id               uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  phone                 text        NOT NULL,
  instance_id           uuid        REFERENCES public.whatsapp_instances(id) ON DELETE CASCADE,
  kind                  text        NOT NULL,
  state                 jsonb       NOT NULL DEFAULT '{}'::jsonb,
  expires_at            timestamptz NOT NULL,
  updated_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, phone)
);
CREATE INDEX IF NOT EXISTS idx_appt_wa_sessions_instance ON public.appointment_wa_sessions (instance_id);
CREATE INDEX IF NOT EXISTS idx_appt_wa_sessions_expiry ON public.appointment_wa_sessions (expires_at);

-- ── Queue / turn system ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.queue_lines (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name                  text        NOT NULL,
  token                 text        NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
  is_open               boolean     NOT NULL DEFAULT true,
  prefix                text        NOT NULL DEFAULT 'A',
  avg_service_min       integer     NOT NULL DEFAULT 10 CHECK (avg_service_min BETWEEN 1 AND 240),
  notify_ahead          integer     NOT NULL DEFAULT 3 CHECK (notify_ahead BETWEEN 0 AND 50),
  welcome_text          text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_queue_lines_user ON public.queue_lines (user_id);

CREATE TABLE IF NOT EXISTS public.queue_tickets (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  line_id               uuid        NOT NULL REFERENCES public.queue_lines(id) ON DELETE CASCADE,
  ticket_date           date        NOT NULL,
  number                integer     NOT NULL,
  customer_name         text,
  customer_phone        text,
  contact_id            uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  status                text        NOT NULL DEFAULT 'waiting'
                        CHECK (status IN ('waiting','called','done','skipped','cancelled')),
  public_token          text        NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
  notified_ahead        boolean     NOT NULL DEFAULT false,
  notified_next         boolean     NOT NULL DEFAULT false,
  called_at             timestamptz,
  finished_at           timestamptz,
  called_by             uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (line_id, ticket_date, number)
);
CREATE INDEX IF NOT EXISTS idx_queue_tickets_line ON public.queue_tickets (line_id, ticket_date, status, number);
CREATE INDEX IF NOT EXISTS idx_queue_tickets_user ON public.queue_tickets (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_queue_tickets_contact ON public.queue_tickets (contact_id);

-- Atomic next number per line and day (no duplicate numbers under concurrency).
CREATE OR REPLACE FUNCTION public.queue_take_number(p_line uuid, p_date date)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_line::text || p_date::text));
  SELECT COALESCE(MAX(number), 0) + 1 INTO n FROM public.queue_tickets WHERE line_id = p_line AND ticket_date = p_date;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.queue_take_number(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_take_number(uuid, date) TO service_role;

-- ── Events & QR tickets ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_events (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  slug                  text        NOT NULL UNIQUE,
  title                 text        NOT NULL,
  description           text,
  venue                 text,
  cover_url             text,
  starts_at             timestamptz NOT NULL,
  ends_at               timestamptz,
  capacity              integer     CHECK (capacity IS NULL OR capacity > 0),
  price                 numeric(12,2) NOT NULL DEFAULT 0,
  currency              text        NOT NULL DEFAULT 'USD',
  is_published          boolean     NOT NULL DEFAULT false,
  registration_open     boolean     NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_events_user ON public.crm_events (user_id, starts_at DESC);

CREATE TABLE IF NOT EXISTS public.event_registrations (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  event_id              uuid        NOT NULL REFERENCES public.crm_events(id) ON DELETE CASCADE,
  contact_id            uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  name                  text        NOT NULL,
  phone                 text        NOT NULL,
  email                 text,
  ticket_code           text        NOT NULL UNIQUE,
  status                text        NOT NULL DEFAULT 'registered'
                        CHECK (status IN ('pending_payment','registered','checked_in','cancelled')),
  payment_id            uuid        REFERENCES public.appointment_payments(id) ON DELETE SET NULL,
  hold_expires_at       timestamptz,
  checked_in_at         timestamptz,
  checked_in_by         uuid,
  ticket_sent_at        timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_event_regs_event ON public.event_registrations (event_id, status);
CREATE INDEX IF NOT EXISTS idx_event_regs_user ON public.event_registrations (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_event_regs_contact ON public.event_registrations (contact_id);
CREATE INDEX IF NOT EXISTS idx_event_regs_payment ON public.event_registrations (payment_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_event_regs_phone ON public.event_registrations (event_id, phone) WHERE status <> 'cancelled';

-- ── Lockdown: server-only tables ──────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'appointment_settings','appointment_staff','appointment_services','appointment_service_staff',
    'appointment_time_off','appointments','appointment_payments','appointment_waitlist',
    'appointment_wa_sessions','queue_lines','queue_tickets','crm_events','event_registrations'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
