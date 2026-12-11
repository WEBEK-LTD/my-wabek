-- 331: CRM AI — journey hand-over to the AI sales agent. Additive and idempotent.
--
-- A journey step "Hand over → AI" (lib/journeys/wire.ts ai.agent →
-- lib/ai-crm/handover.ts startAgentForContact) opens the conversation with an
-- AI message and leaves the journey's instruction here; the agent adds it to
-- its brief on the customer's next messages until it expires (7 days) or a
-- person hands the conversation back (hand-off clears it).

CREATE TABLE IF NOT EXISTS public.ai_agent_goals (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id     uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  goal           text        NOT NULL CHECK (char_length(goal) BETWEEN 1 AND 1000),
  channel        text        NOT NULL DEFAULT 'whatsapp'
                 CHECK (channel IN ('whatsapp', 'instagram', 'messenger', 'telegram', 'sms', 'email')),
  instance_id    uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  conversation_id uuid,
  journey_id     uuid,
  enrolment_id   uuid,
  expires_at     timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, contact_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_agent_goals_expiry ON public.ai_agent_goals (expires_at);

ALTER TABLE public.ai_agent_goals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_agent_goals FROM anon, authenticated;
GRANT ALL ON TABLE public.ai_agent_goals TO service_role;
