-- 160: CRM support desk — customer tickets, categories, SLA policies,
-- business hours and escalation (roadmap #71). Additive and idempotent.
--
-- Not to be confused with support_tickets / support_messages (012), which are
-- the platform tickets between an account and the WABEK team. Everything
-- here is prefixed helpdesk_ and scoped to the account owner (user_id =
-- owner's users.id). Written by the API with the service role only.

-- ── Settings (one row per account) ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.helpdesk_settings (
  user_id               uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  business_hours        jsonb,                        -- { timezone, days: [{open,start,end} × 7, Sunday first] }
  notify_customer       boolean NOT NULL DEFAULT false,-- WhatsApp status messages to the customer
  status_messages       jsonb,                        -- { open?: text, pending?: text, resolved?: text, closed?: text }
  escalate_to           uuid REFERENCES public.users(id) ON DELETE SET NULL, -- default manager (owner or team member)
  ticket_seq            integer NOT NULL DEFAULT 0,
  -- CSAT / NPS (161)
  survey_enabled        boolean NOT NULL DEFAULT false,
  survey_kind           text NOT NULL DEFAULT 'csat' CHECK (survey_kind IN ('csat', 'nps')),
  survey_trigger        text NOT NULL DEFAULT 'ticket' CHECK (survey_trigger IN ('ticket', 'conversation', 'both')),
  survey_question       text,
  survey_thanks         text,
  -- Knowledge base (162)
  kb_ai_enabled         boolean NOT NULL DEFAULT true,  -- chatbot fallback + AI auto-reply answer from the KB
  kb_public_enabled     boolean NOT NULL DEFAULT false,
  kb_public_slug        text,
  kb_public_title       text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS helpdesk_settings_kb_slug_key
  ON public.helpdesk_settings (lower(kb_public_slug)) WHERE kb_public_slug IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_helpdesk_settings_escalate_to ON public.helpdesk_settings (escalate_to);

-- ── Categories ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.helpdesk_categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  color       text NOT NULL DEFAULT 'teal',
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_helpdesk_categories_user ON public.helpdesk_categories (user_id, sort_order);

-- ── SLA policy: one row per priority ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.helpdesk_sla_policies (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  priority                text NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  first_response_minutes  integer CHECK (first_response_minutes IS NULL OR first_response_minutes > 0),
  resolution_minutes      integer CHECK (resolution_minutes IS NULL OR resolution_minutes > 0),
  business_hours          boolean NOT NULL DEFAULT true,
  escalate_to             uuid REFERENCES public.users(id) ON DELETE SET NULL, -- overrides helpdesk_settings.escalate_to
  updated_at              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, priority)
);
CREATE INDEX IF NOT EXISTS idx_helpdesk_sla_escalate_to ON public.helpdesk_sla_policies (escalate_to);

-- ── Tickets ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.helpdesk_tickets (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  number                 integer NOT NULL,
  subject                text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 200),
  description            text,
  status                 text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'on_hold', 'resolved', 'closed')),
  priority               text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  category_id            uuid REFERENCES public.helpdesk_categories(id) ON DELETE SET NULL,
  contact_id             uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  conversation_id        uuid REFERENCES public.conversation_assignments(id) ON DELETE SET NULL,
  instance_id            uuid REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  assignee_id            uuid REFERENCES public.users(id) ON DELETE SET NULL,
  source                 text NOT NULL DEFAULT 'dashboard' CHECK (source IN ('dashboard', 'conversation', 'api', 'ai', 'mobile')),
  tags                   text[] NOT NULL DEFAULT '{}',
  notify_customer        boolean NOT NULL DEFAULT false,
  first_response_at      timestamptz,
  first_response_due_at  timestamptz,
  resolution_due_at      timestamptz,
  resolved_at            timestamptz,
  closed_at              timestamptz,
  escalated_at           timestamptz,
  escalation_level       smallint NOT NULL DEFAULT 0,
  sla_breached           boolean NOT NULL DEFAULT false,
  created_by             uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, number)
);
CREATE INDEX IF NOT EXISTS idx_helpdesk_tickets_user_status ON public.helpdesk_tickets (user_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_helpdesk_tickets_contact ON public.helpdesk_tickets (contact_id);
CREATE INDEX IF NOT EXISTS idx_helpdesk_tickets_conversation ON public.helpdesk_tickets (conversation_id);
CREATE INDEX IF NOT EXISTS idx_helpdesk_tickets_category ON public.helpdesk_tickets (category_id);
CREATE INDEX IF NOT EXISTS idx_helpdesk_tickets_assignee ON public.helpdesk_tickets (assignee_id);
CREATE INDEX IF NOT EXISTS idx_helpdesk_tickets_instance ON public.helpdesk_tickets (instance_id);
CREATE INDEX IF NOT EXISTS idx_helpdesk_tickets_created_by ON public.helpdesk_tickets (created_by);
-- The SLA sweep only looks at open tickets with a due date.
CREATE INDEX IF NOT EXISTS idx_helpdesk_tickets_sla_open
  ON public.helpdesk_tickets (resolution_due_at, first_response_due_at)
  WHERE status NOT IN ('resolved', 'closed');

-- ── Timeline (comments, internal notes, changes, escalations) ───────────────
CREATE TABLE IF NOT EXISTS public.helpdesk_ticket_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id   uuid NOT NULL REFERENCES public.helpdesk_tickets(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,  -- account owner
  actor_id    uuid REFERENCES public.users(id) ON DELETE SET NULL,          -- who did it (NULL = system)
  type        text NOT NULL CHECK (type IN ('created', 'comment', 'note', 'status', 'priority', 'assignee', 'category', 'escalated', 'customer_notified', 'survey')),
  body        text,
  data        jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_helpdesk_events_ticket ON public.helpdesk_ticket_events (ticket_id, created_at);
CREATE INDEX IF NOT EXISTS idx_helpdesk_events_user ON public.helpdesk_ticket_events (user_id);
CREATE INDEX IF NOT EXISTS idx_helpdesk_events_actor ON public.helpdesk_ticket_events (actor_id);

-- ── Next ticket number (atomic per account) ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.helpdesk_next_ticket_number(p_owner uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE n integer;
BEGIN
  INSERT INTO public.helpdesk_settings (user_id, ticket_seq) VALUES (p_owner, 1)
  ON CONFLICT (user_id) DO UPDATE SET ticket_seq = public.helpdesk_settings.ticket_seq + 1, updated_at = now()
  RETURNING ticket_seq INTO n;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.helpdesk_next_ticket_number(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.helpdesk_next_ticket_number(uuid) TO service_role;

-- ── RLS: service role only (the API scopes every query to the owner) ────────
ALTER TABLE public.helpdesk_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.helpdesk_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.helpdesk_sla_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.helpdesk_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.helpdesk_ticket_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.helpdesk_settings, public.helpdesk_categories, public.helpdesk_sla_policies,
  public.helpdesk_tickets, public.helpdesk_ticket_events FROM anon, authenticated;
GRANT ALL ON TABLE public.helpdesk_settings, public.helpdesk_categories, public.helpdesk_sla_policies,
  public.helpdesk_tickets, public.helpdesk_ticket_events TO service_role;
