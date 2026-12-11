-- 281: CRM landing pages and link-in-bio (roadmap #115). Additive, idempotent.
--
-- Public URLs: waabek.com/p/<slug> (landing page) and waabek.com/bio/<slug>
-- (link-in-bio). /l/<code> is already the short-link redirect, so link-in-bio
-- lives under /bio. A slug is unique across both kinds.
--
-- `blocks` is the draft being edited; `published_blocks` is what visitors see
-- (copied on publish). Testimonials reference the account's own review_requests
-- rows (migration 183) by id — never free text.

CREATE TABLE IF NOT EXISTS public.landing_pages (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind             text        NOT NULL DEFAULT 'landing' CHECK (kind IN ('landing', 'bio')),
  slug             text        NOT NULL CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$'),
  title            text        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  status           text        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished')),
  template         text,
  language         text        NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'fr', 'tr')),
  theme            jsonb       NOT NULL DEFAULT '{}'::jsonb,
  seo              jsonb       NOT NULL DEFAULT '{}'::jsonb,
  blocks           jsonb       NOT NULL DEFAULT '[]'::jsonb,
  published_blocks jsonb,
  published_theme  jsonb,
  published_seo    jsonb,
  published_at     timestamptz,
  views            integer     NOT NULL DEFAULT 0,
  clicks           integer     NOT NULL DEFAULT 0,
  leads            integer     NOT NULL DEFAULT 0,
  created_by       uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS landing_pages_slug_key ON public.landing_pages (slug);
CREATE INDEX IF NOT EXISTS landing_pages_user_idx       ON public.landing_pages (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS landing_pages_created_by_idx ON public.landing_pages (created_by) WHERE created_by IS NOT NULL;

-- Visits, clicks and form leads. visitor = salted hash (no raw IPs).
CREATE TABLE IF NOT EXISTS public.landing_page_events (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id     uuid        NOT NULL REFERENCES public.landing_pages(id) ON DELETE CASCADE,
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind        text        NOT NULL CHECK (kind IN ('view', 'click', 'lead')),
  block_id    text,
  target      text,
  visitor     text,
  referrer    text,
  utm         jsonb,
  contact_id  uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  deal_id     uuid,       -- crm_deals.id (no FK: the event outlives a deleted deal)
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS landing_page_events_page_idx    ON public.landing_page_events (page_id, created_at DESC);
CREATE INDEX IF NOT EXISTS landing_page_events_user_idx    ON public.landing_page_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS landing_page_events_contact_idx ON public.landing_page_events (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS landing_page_events_dedupe_idx  ON public.landing_page_events (page_id, visitor, kind, created_at DESC);

-- Counter bump (views / clicks / leads) without a read-modify-write race.
CREATE OR REPLACE FUNCTION public.landing_page_bump(p_page uuid, p_field text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_field = 'views' THEN UPDATE public.landing_pages SET views = views + 1 WHERE id = p_page;
  ELSIF p_field = 'clicks' THEN UPDATE public.landing_pages SET clicks = clicks + 1 WHERE id = p_page;
  ELSIF p_field = 'leads' THEN UPDATE public.landing_pages SET leads = leads + 1 WHERE id = p_page;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.landing_page_bump(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.landing_page_bump(uuid, text) TO service_role;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['landing_pages', 'landing_page_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
