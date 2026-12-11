-- 303: Customer map, rep routes and visits (roadmap #120). Additive.
--
-- field_settings   per account: geocoder (free Nominatim / own key), the
--                  custom field holding customers' addresses, route start.
-- geo_locations    one point per contact (or company, once crm/insights-b2b
--                  lands): from a location shared on WhatsApp, a delivery
--                  address, an address field, a visit check-in or the map.
-- geocode_cache    platform-wide cache of address → point (public map data,
--                  no customer link), so the same address is looked up once.
-- field_visits     planned / done visits with GPS check-in / check-out,
--                  notes, photos (private crm-files bucket) and a version
--                  for offline conflict handling.
-- field_sync_ops   client operation ids already applied (offline replays
--                  from the mobile app are applied once).

CREATE TABLE IF NOT EXISTS public.field_settings (
  user_id              uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  geocoder             text NOT NULL DEFAULT 'nominatim' CHECK (geocoder IN ('nominatim', 'locationiq', 'opencage', 'off')),
  geocoder_key_enc     text,             -- account's own key (lib/secret-box), never returned
  geocoder_key_last4   text,
  auto_geocode         boolean NOT NULL DEFAULT true,
  address_field        text,             -- contacts.custom_fields key with the address
  default_country      text CHECK (default_country IS NULL OR default_country ~ '^[A-Z]{2}$'),
  start_lat            double precision CHECK (start_lat IS NULL OR start_lat BETWEEN -90 AND 90),
  start_lng            double precision CHECK (start_lng IS NULL OR start_lng BETWEEN -180 AND 180),
  start_label          text,
  checkin_radius_m     integer NOT NULL DEFAULT 300 CHECK (checkin_radius_m BETWEEN 25 AND 50000),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.geo_locations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id    uuid REFERENCES public.contacts(id) ON DELETE CASCADE,
  company_id    uuid,              -- companies (crm/insights-b2b) when that lands; no FK on purpose
  lat           double precision CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  lng           double precision CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
  address       text CHECK (address IS NULL OR char_length(address) <= 500),
  source        text NOT NULL CHECK (source IN ('wa_location', 'order', 'address_field', 'manual', 'visit', 'import')),
  status        text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'pending', 'not_found', 'failed')),
  accuracy_m    integer,
  provider      text,
  attempts      integer NOT NULL DEFAULT 0,
  geocoded_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((contact_id IS NOT NULL) <> (company_id IS NOT NULL)),
  CHECK (status <> 'ok' OR (lat IS NOT NULL AND lng IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS geo_locations_contact_key ON public.geo_locations (contact_id) WHERE contact_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS geo_locations_company_key ON public.geo_locations (user_id, company_id) WHERE company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_geo_locations_user ON public.geo_locations (user_id, status);
CREATE INDEX IF NOT EXISTS idx_geo_locations_pending ON public.geo_locations (updated_at) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS public.geocode_cache (
  query_hash  text PRIMARY KEY,      -- sha256(provider-independent normalised query)
  lat         double precision,
  lng         double precision,
  found       boolean NOT NULL,
  provider    text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.field_visits (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id          uuid REFERENCES public.contacts(id) ON DELETE CASCADE,
  company_id          uuid,          -- companies (crm/insights-b2b); no FK on purpose
  rep_id              uuid REFERENCES public.users(id) ON DELETE SET NULL,
  planned_date        date,
  route_position      integer,
  status              text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'done', 'skipped', 'cancelled')),
  purpose             text CHECK (purpose IS NULL OR char_length(purpose) <= 200),
  outcome             text CHECK (outcome IS NULL OR outcome IN ('order', 'follow_up', 'no_answer', 'not_interested', 'other')),
  checkin_at          timestamptz,
  checkin_lat         double precision,
  checkin_lng         double precision,
  checkin_accuracy_m  integer,
  checkin_distance_m  integer,      -- distance from the customer's point at check-in
  checkout_at         timestamptz,
  checkout_lat        double precision,
  checkout_lng        double precision,
  notes               text CHECK (notes IS NULL OR char_length(notes) <= 8000),
  photos              jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{ path, taken_at }]
  client_id           text,          -- id created on the phone (offline creation)
  version             integer NOT NULL DEFAULT 1,
  created_by          uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by          uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (contact_id IS NOT NULL OR company_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_field_visits_user_date ON public.field_visits (user_id, planned_date);
CREATE INDEX IF NOT EXISTS idx_field_visits_rep_date ON public.field_visits (rep_id, planned_date);
CREATE INDEX IF NOT EXISTS idx_field_visits_contact ON public.field_visits (contact_id, checkout_at DESC);
CREATE INDEX IF NOT EXISTS idx_field_visits_created_by ON public.field_visits (created_by);
CREATE INDEX IF NOT EXISTS idx_field_visits_updated_by ON public.field_visits (updated_by);
CREATE UNIQUE INDEX IF NOT EXISTS field_visits_client_key ON public.field_visits (user_id, client_id) WHERE client_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.field_sync_ops (
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  op_id       text NOT NULL CHECK (char_length(op_id) BETWEEN 8 AND 64),
  actor_id    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  result      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, op_id)
);
CREATE INDEX IF NOT EXISTS idx_field_sync_ops_actor ON public.field_sync_ops (actor_id);
CREATE INDEX IF NOT EXISTS idx_field_sync_ops_created ON public.field_sync_ops (created_at);

ALTER TABLE public.field_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.geo_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.geocode_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_sync_ops ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.field_settings, public.geo_locations, public.geocode_cache, public.field_visits, public.field_sync_ops FROM anon, authenticated;
GRANT ALL ON TABLE public.field_settings, public.geo_locations, public.geocode_cache, public.field_visits, public.field_sync_ops TO service_role;
