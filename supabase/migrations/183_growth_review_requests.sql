-- 183: CRM growth — Google review requests (roadmap #36). Additive, idempotent.
--
-- One row per request sent to a customer. The customer opens a short page
-- (/rv/<token>), rates 1–5: happy customers (>= threshold) are sent on to the
-- account's Google review link (clicked_at), unhappy ones leave private
-- feedback first (feedback / feedback_at) that the account sees in the dashboard.

CREATE TABLE IF NOT EXISTS public.review_requests (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token         text        NOT NULL,
  phone         text        NOT NULL,
  name          text,
  contact_id    uuid,                              -- contacts.id (no FK)
  trigger       text        NOT NULL DEFAULT 'manual' CHECK (trigger IN ('manual', 'purchase', 'conversation_closed', 'api')),
  order_ref     text,
  language      text        NOT NULL DEFAULT 'en',
  status        text        NOT NULL DEFAULT 'scheduled'
                CHECK (status IN ('scheduled', 'sent', 'opened', 'rated', 'clicked', 'feedback', 'failed', 'skipped')),
  send_at       timestamptz NOT NULL DEFAULT now(),
  sent_at       timestamptz,
  opened_at     timestamptz,
  rating        smallint    CHECK (rating BETWEEN 1 AND 5),
  rated_at      timestamptz,
  clicked_at    timestamptz,
  feedback      text,
  feedback_at   timestamptz,
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS review_requests_token_key ON public.review_requests (token);
CREATE INDEX IF NOT EXISTS review_requests_user_created_idx ON public.review_requests (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS review_requests_due_idx ON public.review_requests (send_at) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS review_requests_user_phone_idx ON public.review_requests (user_id, phone, created_at DESC);

ALTER TABLE public.review_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.review_requests FROM anon, authenticated;
GRANT ALL ON TABLE public.review_requests TO service_role;
