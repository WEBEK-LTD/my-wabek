-- 260: Own delivery management (roadmap #63). Additive and idempotent: safe to re-run.
--
-- Couriers (team members or external drivers with a phone), delivery jobs for
-- commerce orders (commerce_orders, migration 140) and COD orders (crm_orders,
-- migration 120), status timeline, proof of delivery (photo in the private
-- crm-files bucket, signature as server-rendered SVG, OTP code), cash
-- collected for COD and end-of-day reconciliation per courier.
--
-- Every row belongs to the account owner (user_id = owner id). All tables are
-- server-only (RLS on, no anon/authenticated grants): the app reads and writes
-- them with the service role behind requireMemberAccess('delivery'), the
-- courier's secret link (token hash) or the customer's tracking token.
--
-- The application tolerates this migration not being applied yet: the
-- delivery pages show a "not set up yet" state.

-- ── Plan gating ───────────────────────────────────────────────────────────────
--   allow_delivery   own couriers, routes, proof of delivery, COD cash   Pro, Business
--   max_couriers     active couriers                                      Pro 10 · Business unlimited (-1)
-- Defaults are closed so a custom plan never gets delivery by accident. The
-- standard plans are seeded only on the first run (when allow_delivery is
-- added), so a re-run never overwrites what an admin changed in /admin/plans.
DO $$
DECLARE first_run boolean;
BEGIN
  first_run := NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'allow_delivery');

  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_delivery boolean DEFAULT false;
  ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_couriers   integer DEFAULT 0;

  IF first_run THEN
    UPDATE public.plans SET allow_delivery = false, max_couriers = 0 WHERE name ILIKE 'free' OR name ILIKE 'starter';
    UPDATE public.plans SET allow_delivery = true,  max_couriers = 10 WHERE name ILIKE 'pro';
    UPDATE public.plans SET allow_delivery = true,  max_couriers = -1 WHERE name ILIKE 'business';
  END IF;
END $$;

-- Proof-of-delivery photos live in the private CRM bucket (also created by 164).
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('crm-files', 'crm-files', false, 26214400)
ON CONFLICT (id) DO NOTHING;

-- ── Settings (one row per account) ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.delivery_settings (
  user_id               uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  timezone              text        NOT NULL DEFAULT 'UTC',
  instance_id           uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  -- Proof required before a job can be marked delivered.
  require_photo         boolean     NOT NULL DEFAULT false,
  require_signature     boolean     NOT NULL DEFAULT false,
  require_otp           boolean     NOT NULL DEFAULT false,
  -- Customer messages.
  notify_on_the_way     boolean     NOT NULL DEFAULT true,
  notify_failed         boolean     NOT NULL DEFAULT true,
  -- ETA when the courier has not shared a location: minutes per stop.
  minutes_per_stop      integer     NOT NULL DEFAULT 20 CHECK (minutes_per_stop BETWEEN 1 AND 240),
  avg_speed_kmh         integer     NOT NULL DEFAULT 25 CHECK (avg_speed_kmh BETWEEN 5 AND 120),
  -- Auto-assign new jobs by delivery zone (courier.zone_ids).
  auto_assign_by_zone   boolean     NOT NULL DEFAULT true,
  -- Commerce order status when a job is created / picked up / delivered.
  sync_commerce_status  boolean     NOT NULL DEFAULT true,
  messages              jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- per-language overrides (lib/delivery/messaging.ts)
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS delivery_settings_instance_idx ON public.delivery_settings (instance_id) WHERE instance_id IS NOT NULL;

-- ── Couriers ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.delivery_couriers (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- A team member (users.id of the member) — they also see their route in the app.
  member_user_id    uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  name              text        NOT NULL,
  phone             text        NOT NULL,
  vehicle           text,
  zone_ids          uuid[]      NOT NULL DEFAULT '{}',
  language          text        NOT NULL DEFAULT 'ar',
  is_active         boolean     NOT NULL DEFAULT true,
  -- Secret courier link: only the SHA-256 of the token is stored.
  link_token_hash   text,
  link_hint         text,
  link_created_at   timestamptz,
  last_lat          double precision,
  last_lng          double precision,
  last_seen_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS delivery_couriers_user_idx ON public.delivery_couriers (user_id, is_active, name);
CREATE INDEX IF NOT EXISTS delivery_couriers_member_idx ON public.delivery_couriers (member_user_id) WHERE member_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS delivery_couriers_token_key ON public.delivery_couriers (link_token_hash) WHERE link_token_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS delivery_couriers_member_key ON public.delivery_couriers (user_id, member_user_id) WHERE member_user_id IS NOT NULL;

-- ── End-of-day cash reconciliation ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.delivery_settlements (
  id             uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid          NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  courier_id     uuid          NOT NULL REFERENCES public.delivery_couriers(id) ON DELETE CASCADE,
  route_date     date          NOT NULL,
  currency       text          NOT NULL DEFAULT 'USD',
  expected       numeric(14,3) NOT NULL DEFAULT 0,
  received       numeric(14,3) NOT NULL DEFAULT 0,
  difference     numeric(14,3) NOT NULL DEFAULT 0,
  jobs_count     integer       NOT NULL DEFAULT 0,
  note           text,
  settled_by     uuid          REFERENCES public.users(id) ON DELETE SET NULL,
  created_at     timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS delivery_settlements_user_idx ON public.delivery_settlements (user_id, route_date DESC);
CREATE INDEX IF NOT EXISTS delivery_settlements_courier_idx ON public.delivery_settlements (courier_id, route_date DESC);
CREATE INDEX IF NOT EXISTS delivery_settlements_settled_by_idx ON public.delivery_settlements (settled_by) WHERE settled_by IS NOT NULL;

-- ── Jobs (one delivery of one order) ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.delivery_jobs (
  id                 uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid          NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  courier_id         uuid          REFERENCES public.delivery_couriers(id) ON DELETE SET NULL,
  order_kind         text          NOT NULL CHECK (order_kind IN ('commerce', 'cod')),
  commerce_order_id  uuid          REFERENCES public.commerce_orders(id) ON DELETE CASCADE,
  cod_order_id       uuid          REFERENCES public.crm_orders(id) ON DELETE CASCADE,
  order_ref          text,                         -- order number shown to people
  contact_id         uuid          REFERENCES public.contacts(id) ON DELETE SET NULL,
  instance_id        uuid          REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  status             text          NOT NULL DEFAULT 'assigned'
                     CHECK (status IN ('unassigned', 'assigned', 'picked_up', 'on_the_way', 'delivered', 'failed', 'cancelled')),
  route_date         date          NOT NULL DEFAULT CURRENT_DATE,
  sequence           integer       NOT NULL DEFAULT 0,
  customer_name      text,
  customer_phone     text,
  language           text          NOT NULL DEFAULT 'ar',
  address_text       text,
  city               text,
  lat                double precision,
  lng                double precision,
  delivery_zone_id   uuid          REFERENCES public.commerce_delivery_zones(id) ON DELETE SET NULL,
  currency           text          NOT NULL DEFAULT 'USD',
  cod_amount         numeric(14,3) NOT NULL DEFAULT 0,   -- cash to collect
  cash_collected     numeric(14,3),
  notes              text,
  failure_reason     text,
  failure_note       text,
  -- Proof of delivery.
  otp_hash           text,
  otp_sent_at        timestamptz,
  otp_attempts       integer       NOT NULL DEFAULT 0,
  otp_verified_at    timestamptz,
  photo_path         text,
  signature_svg      text,
  -- Customer tracking page (/t/d/<token>) — read-only status + ETA.
  track_token        text          NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', ''),
  eta_at             timestamptz,
  assigned_at        timestamptz,
  picked_up_at       timestamptz,
  on_the_way_at      timestamptz,
  delivered_at       timestamptz,
  failed_at          timestamptz,
  cancelled_at       timestamptz,
  settlement_id      uuid          REFERENCES public.delivery_settlements(id) ON DELETE SET NULL,
  created_by         uuid          REFERENCES public.users(id) ON DELETE SET NULL,
  created_at         timestamptz   NOT NULL DEFAULT now(),
  updated_at         timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT delivery_jobs_order_ck CHECK (
    (order_kind = 'commerce' AND commerce_order_id IS NOT NULL AND cod_order_id IS NULL) OR
    (order_kind = 'cod' AND cod_order_id IS NOT NULL AND commerce_order_id IS NULL))
);
CREATE INDEX IF NOT EXISTS delivery_jobs_user_date_idx ON public.delivery_jobs (user_id, route_date, status);
CREATE INDEX IF NOT EXISTS delivery_jobs_courier_idx ON public.delivery_jobs (courier_id, route_date, sequence) WHERE courier_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS delivery_jobs_commerce_idx ON public.delivery_jobs (commerce_order_id) WHERE commerce_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS delivery_jobs_cod_idx ON public.delivery_jobs (cod_order_id) WHERE cod_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS delivery_jobs_contact_idx ON public.delivery_jobs (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS delivery_jobs_instance_idx ON public.delivery_jobs (instance_id) WHERE instance_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS delivery_jobs_zone_idx ON public.delivery_jobs (delivery_zone_id) WHERE delivery_zone_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS delivery_jobs_settlement_idx ON public.delivery_jobs (settlement_id) WHERE settlement_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS delivery_jobs_created_by_idx ON public.delivery_jobs (created_by) WHERE created_by IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS delivery_jobs_track_key ON public.delivery_jobs (track_token);
-- One open delivery per order (a failed / cancelled one can be retried).
CREATE UNIQUE INDEX IF NOT EXISTS delivery_jobs_open_commerce_key ON public.delivery_jobs (commerce_order_id)
  WHERE commerce_order_id IS NOT NULL AND status IN ('unassigned', 'assigned', 'picked_up', 'on_the_way', 'delivered');
CREATE UNIQUE INDEX IF NOT EXISTS delivery_jobs_open_cod_key ON public.delivery_jobs (cod_order_id)
  WHERE cod_order_id IS NOT NULL AND status IN ('unassigned', 'assigned', 'picked_up', 'on_the_way', 'delivered');

-- ── Timeline ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.delivery_job_events (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  job_id      uuid        NOT NULL REFERENCES public.delivery_jobs(id) ON DELETE CASCADE,
  type        text        NOT NULL,             -- status | assign | otp_sent | otp_failed | proof | message | cash | note
  from_status text,
  to_status   text,
  actor_kind  text        NOT NULL DEFAULT 'staff' CHECK (actor_kind IN ('staff', 'courier', 'system', 'api')),
  actor_id    uuid,                             -- users.id (staff) or delivery_couriers.id (courier)
  lat         double precision,
  lng         double precision,
  details     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS delivery_job_events_job_idx ON public.delivery_job_events (job_id, created_at);
CREATE INDEX IF NOT EXISTS delivery_job_events_user_idx ON public.delivery_job_events (user_id, created_at DESC);

-- ── Lockdown: server-only tables ──────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['delivery_settings', 'delivery_couriers', 'delivery_settlements', 'delivery_jobs', 'delivery_job_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
