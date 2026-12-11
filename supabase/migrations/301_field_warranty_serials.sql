-- 301: Warranty QR labels on the product box (roadmap #118). Additive.
-- Registration itself stays in crm-support (165: warranty_registration_pages,
-- warranties, /warranty/<slug>). This adds:
--
-- warranty_serial_batches  a printed batch of labels for one registration page
-- warranty_serials         one unique serial per label (QR = /warranty/<slug>?s=<serial>)
-- warranty_scans           every scan / registration attempt (analytics + fake detection)
-- warranty_registration_pages.serial_mode
--     'free'      any serial (or none) is accepted — the existing behaviour
--     'validated' the serial must be one of the page's printed serials and
--                 can be registered once

ALTER TABLE public.warranty_registration_pages ADD COLUMN IF NOT EXISTS serial_mode text NOT NULL DEFAULT 'free';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.warranty_registration_pages'::regclass AND conname = 'warranty_pages_serial_mode_check') THEN
    ALTER TABLE public.warranty_registration_pages ADD CONSTRAINT warranty_pages_serial_mode_check CHECK (serial_mode IN ('free', 'validated'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.warranty_serial_batches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  page_id       uuid NOT NULL REFERENCES public.warranty_registration_pages(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  prefix        text NOT NULL DEFAULT '' CHECK (prefix ~ '^[A-Z0-9]{0,6}$'),
  quantity      integer NOT NULL CHECK (quantity BETWEEN 1 AND 5000),
  label_layout  text NOT NULL DEFAULT 'a4_3x8',
  notes         text,
  created_by    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_wsb_user ON public.warranty_serial_batches (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wsb_page ON public.warranty_serial_batches (page_id);
CREATE INDEX IF NOT EXISTS idx_wsb_created_by ON public.warranty_serial_batches (created_by);

CREATE TABLE IF NOT EXISTS public.warranty_serials (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  batch_id        uuid NOT NULL REFERENCES public.warranty_serial_batches(id) ON DELETE CASCADE,
  page_id         uuid NOT NULL REFERENCES public.warranty_registration_pages(id) ON DELETE CASCADE,
  serial          text NOT NULL CHECK (serial ~ '^[A-Z0-9-]{6,40}$'),
  seq             integer NOT NULL,
  status          text NOT NULL DEFAULT 'unused' CHECK (status IN ('unused', 'registered', 'void')),
  warranty_id     uuid REFERENCES public.warranties(id) ON DELETE SET NULL,
  registered_at   timestamptz,
  scans           integer NOT NULL DEFAULT 0,
  first_scan_at   timestamptz,
  last_scan_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
-- Serials are unique per account (a label can never belong to two products).
CREATE UNIQUE INDEX IF NOT EXISTS warranty_serials_user_serial_key ON public.warranty_serials (user_id, serial);
CREATE INDEX IF NOT EXISTS idx_ws_batch ON public.warranty_serials (batch_id, seq);
CREATE INDEX IF NOT EXISTS idx_ws_page ON public.warranty_serials (page_id, status);
CREATE INDEX IF NOT EXISTS idx_ws_warranty ON public.warranty_serials (warranty_id);

CREATE TABLE IF NOT EXISTS public.warranty_scans (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  page_id     uuid NOT NULL REFERENCES public.warranty_registration_pages(id) ON DELETE CASCADE,
  serial_id   uuid REFERENCES public.warranty_serials(id) ON DELETE SET NULL,
  batch_id    uuid REFERENCES public.warranty_serial_batches(id) ON DELETE SET NULL,
  serial_text text,            -- what was scanned / typed (also when unknown)
  outcome     text NOT NULL CHECK (outcome IN ('view', 'registered', 'duplicate', 'unknown', 'void')),
  country     text,
  device      text,
  ip_hash     text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_wscan_user ON public.warranty_scans (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wscan_page ON public.warranty_scans (page_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wscan_serial ON public.warranty_scans (serial_id);
CREATE INDEX IF NOT EXISTS idx_wscan_batch ON public.warranty_scans (batch_id);

-- Claim a serial for a warranty exactly once (race-safe).
CREATE OR REPLACE FUNCTION public.warranty_claim_serial(p_serial uuid, p_warranty uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH u AS (
    UPDATE public.warranty_serials SET status = 'registered', warranty_id = p_warranty, registered_at = now()
    WHERE id = p_serial AND status = 'unused' RETURNING 1
  ) SELECT EXISTS (SELECT 1 FROM u);
$$;
REVOKE ALL ON FUNCTION public.warranty_claim_serial(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.warranty_claim_serial(uuid, uuid) TO service_role;

-- Count a scan on the serial row.
CREATE OR REPLACE FUNCTION public.warranty_serial_scanned(p_serial uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.warranty_serials
     SET scans = scans + 1, first_scan_at = COALESCE(first_scan_at, now()), last_scan_at = now()
   WHERE id = p_serial;
$$;
REVOKE ALL ON FUNCTION public.warranty_serial_scanned(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.warranty_serial_scanned(uuid) TO service_role;

ALTER TABLE public.warranty_serial_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warranty_serials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warranty_scans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.warranty_serial_batches, public.warranty_serials, public.warranty_scans FROM anon, authenticated;
GRANT ALL ON TABLE public.warranty_serial_batches, public.warranty_serials, public.warranty_scans TO service_role;
