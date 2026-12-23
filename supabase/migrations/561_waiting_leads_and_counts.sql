-- Landing pages and website forms: no lead is lost, and every one is counted.
--
-- 1. When the account had reached its contact limit, a landing page answered
--    the visitor with an error and kept nothing. landing_page_waiting_leads
--    keeps the answers (one row per page and phone number, the latest
--    answers) until somebody turns them into contacts or deletes them.
-- 2. The counters of a website form and of a WhatsApp Flow were read and then
--    written, so two at the same moment counted once. capture_count adds one
--    in a single statement.
--
-- Additive and idempotent.

CREATE TABLE IF NOT EXISTS public.landing_page_waiting_leads (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  page_id     uuid        NOT NULL REFERENCES public.landing_pages(id) ON DELETE CASCADE,
  event_id    uuid        REFERENCES public.landing_page_events(id) ON DELETE SET NULL,
  phone       text        NOT NULL,
  data        jsonb       NOT NULL DEFAULT '{}'::jsonb,  -- answers by field key
  block       jsonb       NOT NULL DEFAULT '{}'::jsonb,  -- the form as it was sent (labels, tag, deal settings)
  utm         jsonb,
  taken_at    timestamptz,                               -- being turned into a contact
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (page_id, phone)
);
CREATE INDEX IF NOT EXISTS landing_page_waiting_leads_user_idx ON public.landing_page_waiting_leads (user_id, phone);
CREATE INDEX IF NOT EXISTS landing_page_waiting_leads_event_idx ON public.landing_page_waiting_leads (event_id) WHERE event_id IS NOT NULL;

ALTER TABLE public.landing_page_waiting_leads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.landing_page_waiting_leads FROM anon, authenticated;
GRANT ALL ON TABLE public.landing_page_waiting_leads TO service_role;

CREATE OR REPLACE FUNCTION public.capture_count(p_kind text, p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_kind = 'lead_form' THEN
    UPDATE lead_forms SET submissions_count = COALESCE(submissions_count, 0) + 1, last_submission_at = now() WHERE id = p_id;
  ELSIF p_kind = 'wa_flow_sent' THEN
    UPDATE wa_flows SET sends_count = COALESCE(sends_count, 0) + 1 WHERE id = p_id;
  ELSE
    RAISE EXCEPTION 'unknown kind %', p_kind;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.capture_count(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.capture_count(text, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
