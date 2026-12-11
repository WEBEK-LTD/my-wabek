-- 221: CRM AI — sales agent on WhatsApp (roadmap #84). Additive and idempotent.
--
-- The agent EXTENDS the existing AI auto-reply (ai_settings, migration 010):
-- when a number has an enabled agent config, the AI step of the bot
-- orchestrator runs the agent instead of the plain reply — never both.
--
--   * ai_agent_configs — one per WhatsApp number: guardrails, capabilities,
--     qualification fields, working hours, hand-off rules, review mode.
--   * ai_agent_actions — full transparency log: every reply, question, booking,
--     product / quote / payment link, deal change, field update and hand-off,
--     with its reason and confidence. Rows in `pending_review` wait for a
--     human (review mode) and are executed only once approved.

CREATE TABLE IF NOT EXISTS public.ai_agent_configs (
  id                     uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instance_id            uuid        NOT NULL REFERENCES public.whatsapp_instances(id) ON DELETE CASCADE,
  enabled                boolean     NOT NULL DEFAULT false,
  review_mode            text        NOT NULL DEFAULT 'review' CHECK (review_mode IN ('auto', 'review', 'actions_review')),
  business_brief         text        CHECK (char_length(business_brief) <= 4000),
  allowed_topics         text[]      NOT NULL DEFAULT '{}',
  blocked_topics         text[]      NOT NULL DEFAULT '{}',
  max_discount_pct       numeric(5,2) NOT NULL DEFAULT 0 CHECK (max_discount_pct BETWEEN 0 AND 90),
  confidence_threshold   numeric(3,2) NOT NULL DEFAULT 0.65 CHECK (confidence_threshold BETWEEN 0 AND 1),
  hours_mode             text        NOT NULL DEFAULT 'always' CHECK (hours_mode IN ('always', 'within', 'outside')),
  working_hours          jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- { mon: [{start:'09:00', end:'17:00'}], … }
  timezone               text        NOT NULL DEFAULT 'UTC',
  qualify_enabled        boolean     NOT NULL DEFAULT true,
  qualify_fields         jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- { budget: 'field_key', need: …, timeline: … }
  can_book               boolean     NOT NULL DEFAULT false,
  can_send_products      boolean     NOT NULL DEFAULT false,
  can_send_quotes        boolean     NOT NULL DEFAULT false,
  can_payment_links      boolean     NOT NULL DEFAULT false,
  can_manage_deals       boolean     NOT NULL DEFAULT false,
  pipeline_id            uuid,                                       -- crm_pipelines (no FK: CRM may be absent)
  handoff_vip            boolean     NOT NULL DEFAULT true,
  handoff_negative       boolean     NOT NULL DEFAULT true,
  handoff_low_confidence boolean     NOT NULL DEFAULT true,
  handoff_assign_to      uuid,                                       -- account person, else unassigned
  max_turns_per_day      integer     NOT NULL DEFAULT 30 CHECK (max_turns_per_day BETWEEN 1 AND 500),
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, instance_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_agent_configs_instance ON public.ai_agent_configs (instance_id);

CREATE TABLE IF NOT EXISTS public.ai_agent_actions (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instance_id      uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  contact_id       uuid        REFERENCES public.contacts(id) ON DELETE CASCADE,
  run_id           uuid        NOT NULL,                             -- one agent turn = one run
  kind             text        NOT NULL CHECK (kind IN ('reply', 'qualify', 'set_field', 'offer_slots', 'book', 'send_product',
                                 'send_quote', 'payment_link', 'create_deal', 'advance_deal', 'handoff', 'blocked')),
  status           text        NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'pending_review', 'approved', 'rejected', 'failed', 'skipped', 'expired')),
  payload          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  result           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  reason           text,
  confidence       numeric(3,2),
  inbound_excerpt  text,
  reply_text       text,
  error            text,
  reviewed_by      uuid,
  reviewed_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_agent_actions_user ON public.ai_agent_actions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_agent_actions_review ON public.ai_agent_actions (user_id, created_at DESC) WHERE status = 'pending_review';
CREATE INDEX IF NOT EXISTS idx_ai_agent_actions_contact ON public.ai_agent_actions (contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_agent_actions_run ON public.ai_agent_actions (run_id);
CREATE INDEX IF NOT EXISTS idx_ai_agent_actions_instance ON public.ai_agent_actions (instance_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_agent_configs', 'ai_agent_actions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
