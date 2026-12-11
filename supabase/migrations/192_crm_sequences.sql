-- ============================================================================
-- 192: Follow-up sequences (#32) — multi-step timed messages and tasks.
--
-- A sequence has ordered steps (wait N minutes, then send a text / approved
-- template / media, or create a task). A contact is enrolled manually, by an
-- automation rule (crm_automation_rules action "enroll_sequence") or through
-- the public API; the every-minute runner sends the due steps and stops the
-- enrollment when the customer replies, books, pays or the deal is won/lost.
--
-- Additive and idempotent. Server-only tables (RLS on, service role only).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.crm_sequences (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name                 text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  description          text        CHECK (description IS NULL OR char_length(description) <= 500),
  is_active            boolean     NOT NULL DEFAULT true,
  instance_id          uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL, -- NULL = default number
  stop_on_reply        boolean     NOT NULL DEFAULT true,
  stop_on_booking      boolean     NOT NULL DEFAULT true,
  stop_on_payment      boolean     NOT NULL DEFAULT true,
  stop_on_deal_closed  boolean     NOT NULL DEFAULT true,
  send_window          jsonb,      -- optional { timezone, days: [{open,start,end} × 7] }: steps wait for it
  created_by           uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_sequences_user ON public.crm_sequences (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_sequences_instance ON public.crm_sequences (instance_id) WHERE instance_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_sequences_created_by ON public.crm_sequences (created_by) WHERE created_by IS NOT NULL;

-- kind / config:
--   text      { text }                                     (inside the 24 h window; template fallback below)
--   template  { template_name, template_lang, params: [..], text }   approved Meta template (Cloud API); text for WhatsApp Web
--   media     { media_url, media_type: image|video|document, caption }
--   task      { title, description?, priority?, due_in_hours?, assignee: 'deal_owner'|'contact_owner'|<uuid> }
-- Every message config may also carry { template_name, template_lang } used when the window is closed.
CREATE TABLE IF NOT EXISTS public.crm_sequence_steps (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  sequence_id    uuid        NOT NULL REFERENCES public.crm_sequences(id) ON DELETE CASCADE,
  position       integer     NOT NULL DEFAULT 0,
  delay_minutes  integer     NOT NULL DEFAULT 0 CHECK (delay_minutes BETWEEN 0 AND 525600),
  kind           text        NOT NULL CHECK (kind IN ('text', 'template', 'media', 'task')),
  config         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_sequence_steps_sequence ON public.crm_sequence_steps (sequence_id, position);
CREATE INDEX IF NOT EXISTS idx_crm_sequence_steps_user ON public.crm_sequence_steps (user_id);

CREATE TABLE IF NOT EXISTS public.crm_sequence_enrollments (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  sequence_id       uuid        NOT NULL REFERENCES public.crm_sequences(id) ON DELETE CASCADE,
  contact_id        uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  deal_id           uuid        REFERENCES public.crm_deals(id) ON DELETE SET NULL,
  status            text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'stopped', 'failed')),
  next_step         integer     NOT NULL DEFAULT 0,        -- index into the ordered steps
  next_run_at       timestamptz,
  stop_reason       text        CHECK (stop_reason IS NULL OR stop_reason IN (
                      'reply', 'booking', 'payment', 'deal_won', 'deal_lost', 'manual', 'api', 'opted_out', 'sequence_paused', 'no_number', 'contact_gone')),
  enrolled_by       text        NOT NULL DEFAULT 'manual' CHECK (enrolled_by IN ('manual', 'rule', 'api')),
  enrolled_by_user  uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  rule_id           uuid        REFERENCES public.crm_automation_rules(id) ON DELETE SET NULL,
  last_step_id      uuid,       -- step sent last (reply stats)
  enrolled_at       timestamptz NOT NULL DEFAULT now(),
  finished_at       timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
-- One active enrollment per contact and sequence.
CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_sequence_enrollments_active ON public.crm_sequence_enrollments (sequence_id, contact_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_crm_sequence_enrollments_due ON public.crm_sequence_enrollments (next_run_at) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_crm_sequence_enrollments_contact ON public.crm_sequence_enrollments (user_id, contact_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_crm_sequence_enrollments_sequence ON public.crm_sequence_enrollments (sequence_id, enrolled_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_sequence_enrollments_contact_fk ON public.crm_sequence_enrollments (contact_id);
CREATE INDEX IF NOT EXISTS idx_crm_sequence_enrollments_deal ON public.crm_sequence_enrollments (deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_sequence_enrollments_user_by ON public.crm_sequence_enrollments (enrolled_by_user) WHERE enrolled_by_user IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_sequence_enrollments_rule ON public.crm_sequence_enrollments (rule_id) WHERE rule_id IS NOT NULL;

-- One row per step outcome (per-step stats): sent | failed | skipped | task | replied.
CREATE TABLE IF NOT EXISTS public.crm_sequence_deliveries (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  sequence_id    uuid        NOT NULL REFERENCES public.crm_sequences(id) ON DELETE CASCADE,
  enrollment_id  uuid        NOT NULL REFERENCES public.crm_sequence_enrollments(id) ON DELETE CASCADE,
  step_id        uuid        REFERENCES public.crm_sequence_steps(id) ON DELETE SET NULL,
  status         text        NOT NULL CHECK (status IN ('sent', 'failed', 'skipped', 'task', 'replied')),
  error          text        CHECK (error IS NULL OR char_length(error) <= 300),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_sequence_deliveries_step ON public.crm_sequence_deliveries (step_id, status);
CREATE INDEX IF NOT EXISTS idx_crm_sequence_deliveries_enrollment ON public.crm_sequence_deliveries (enrollment_id, created_at);
CREATE INDEX IF NOT EXISTS idx_crm_sequence_deliveries_sequence ON public.crm_sequence_deliveries (sequence_id);
CREATE INDEX IF NOT EXISTS idx_crm_sequence_deliveries_user ON public.crm_sequence_deliveries (user_id);

-- Per-step counts in one round trip.
CREATE OR REPLACE FUNCTION public.crm_sequence_step_stats(p_owner uuid, p_sequence uuid)
RETURNS TABLE (step_id uuid, status text, n bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT d.step_id, d.status, count(*)
  FROM public.crm_sequence_deliveries d
  WHERE d.user_id = p_owner AND d.sequence_id = p_sequence AND d.step_id IS NOT NULL
  GROUP BY d.step_id, d.status
$$;

-- Enrollment counts per sequence and status (list page).
CREATE OR REPLACE FUNCTION public.crm_sequence_enrollment_counts(p_owner uuid)
RETURNS TABLE (sequence_id uuid, status text, n bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT e.sequence_id, e.status, count(*)
  FROM public.crm_sequence_enrollments e
  WHERE e.user_id = p_owner
  GROUP BY e.sequence_id, e.status
$$;

ALTER TABLE public.crm_sequences            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_sequence_steps       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_sequence_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_sequence_deliveries  ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.crm_sequences, public.crm_sequence_steps, public.crm_sequence_enrollments, public.crm_sequence_deliveries FROM anon, authenticated;
GRANT ALL ON TABLE public.crm_sequences, public.crm_sequence_steps, public.crm_sequence_enrollments, public.crm_sequence_deliveries TO service_role;
REVOKE ALL ON FUNCTION public.crm_sequence_step_stats(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_sequence_step_stats(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.crm_sequence_enrollment_counts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_sequence_enrollment_counts(uuid) TO service_role;
