-- 253: Google reviews monitoring (roadmap #110, crm/channels). Additive, idempotent.
--
--   google_review_connections  one Google Business Profile location per account (owner):
--                              sealed OAuth refresh token (lib/secret-box), chosen
--                              account / location, alert + auto-ticket settings, sync state
--   google_reviews             reviews pulled from the location (unique per location + review id),
--                              our copy of the reply, the support ticket opened for a negative
--                              review, the review request (lib/growth) it is attributed to
--   google_review_templates    saved replies ({name} / {business} placeholders)
--
-- Server-only tables (service_role); every row is scoped to the account owner (user_id).
-- Plan gating: plans.allow_google_reviews (migration 259).

CREATE TABLE IF NOT EXISTS public.google_review_connections (
  user_id             uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  refresh_token       text,                      -- sealed (secret-box, aad google_review_connections:<user_id>)
  google_email        text,
  account_name        text,                      -- 'accounts/123'
  location_name       text,                      -- 'locations/456'
  location_title      text,
  location_address    text,
  review_url          text,                      -- metadata.newReviewUri of the location
  maps_url            text,
  alerts_enabled      boolean     NOT NULL DEFAULT true,
  negative_threshold  smallint    NOT NULL DEFAULT 3 CHECK (negative_threshold BETWEEN 1 AND 3),
  auto_ticket         boolean     NOT NULL DEFAULT true,
  initial_sync_done   boolean     NOT NULL DEFAULT false,
  total_review_count  integer,
  average_rating      numeric(3,2),
  last_synced_at      timestamptz,
  last_sync_error     text,
  connected_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_google_review_conn_sync ON public.google_review_connections(last_synced_at NULLS FIRST)
  WHERE refresh_token IS NOT NULL AND location_name IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.google_reviews (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  location_name      text        NOT NULL,
  review_id          text        NOT NULL,
  star               smallint    CHECK (star BETWEEN 1 AND 5),
  comment            text,
  reviewer_name      text,
  reviewer_photo_url text,
  is_anonymous       boolean     NOT NULL DEFAULT false,
  review_created_at  timestamptz,
  review_updated_at  timestamptz,
  reply              text,
  reply_updated_at   timestamptz,
  replied_by         uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  ticket_id          uuid        REFERENCES public.helpdesk_tickets(id) ON DELETE SET NULL,
  request_id         uuid        REFERENCES public.review_requests(id) ON DELETE SET NULL,
  contact_id         uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  notified_at        timestamptz,
  first_seen_at      timestamptz NOT NULL DEFAULT now(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT google_reviews_unique UNIQUE (user_id, location_name, review_id)
);
CREATE INDEX IF NOT EXISTS idx_google_reviews_user_created ON public.google_reviews(user_id, review_created_at DESC);
CREATE INDEX IF NOT EXISTS idx_google_reviews_ticket  ON public.google_reviews(ticket_id)  WHERE ticket_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_google_reviews_request ON public.google_reviews(request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_google_reviews_contact ON public.google_reviews(contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_google_reviews_replied_by ON public.google_reviews(replied_by) WHERE replied_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.google_review_templates (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name        text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  body        text        NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_google_review_templates_user ON public.google_review_templates(user_id);

-- ── Lockdown: server-only tables ────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['google_review_connections', 'google_reviews', 'google_review_templates']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
