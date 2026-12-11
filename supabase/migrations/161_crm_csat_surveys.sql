-- 161: CSAT / NPS surveys after a ticket or conversation is closed (roadmap #72).
-- Settings live on helpdesk_settings (160). Additive and idempotent.

CREATE TABLE IF NOT EXISTS public.helpdesk_surveys (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('csat', 'nps')),
  trigger          text NOT NULL CHECK (trigger IN ('ticket', 'conversation', 'manual')),
  contact_id       uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  conversation_id  uuid REFERENCES public.conversation_assignments(id) ON DELETE SET NULL,
  ticket_id        uuid REFERENCES public.helpdesk_tickets(id) ON DELETE SET NULL,
  instance_id      uuid REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  agent_id         uuid REFERENCES public.users(id) ON DELETE SET NULL,  -- who handled it (assignee)
  phone            text NOT NULL,
  channel          text NOT NULL CHECK (channel IN ('cloud_api', 'wa_web')),
  status           text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'answered', 'expired', 'failed')),
  score            smallint CHECK (score IS NULL OR score BETWEEN 0 AND 10),
  comment          text,
  sent_at          timestamptz NOT NULL DEFAULT now(),
  answered_at      timestamptz,
  expires_at       timestamptz NOT NULL DEFAULT (now() + interval '3 days')
);
CREATE INDEX IF NOT EXISTS idx_helpdesk_surveys_user_sent ON public.helpdesk_surveys (user_id, sent_at DESC);
-- Reply matching: the newest open survey of a phone for an account.
CREATE INDEX IF NOT EXISTS idx_helpdesk_surveys_pending
  ON public.helpdesk_surveys (user_id, phone, sent_at DESC) WHERE status = 'sent';
CREATE INDEX IF NOT EXISTS idx_helpdesk_surveys_contact ON public.helpdesk_surveys (contact_id);
CREATE INDEX IF NOT EXISTS idx_helpdesk_surveys_conversation ON public.helpdesk_surveys (conversation_id);
CREATE INDEX IF NOT EXISTS idx_helpdesk_surveys_ticket ON public.helpdesk_surveys (ticket_id);
CREATE INDEX IF NOT EXISTS idx_helpdesk_surveys_instance ON public.helpdesk_surveys (instance_id);
CREATE INDEX IF NOT EXISTS idx_helpdesk_surveys_agent ON public.helpdesk_surveys (agent_id);

ALTER TABLE public.helpdesk_surveys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.helpdesk_surveys FROM anon, authenticated;
GRANT ALL ON TABLE public.helpdesk_surveys TO service_role;
