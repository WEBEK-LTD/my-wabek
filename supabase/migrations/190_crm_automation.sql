-- ============================================================================
-- 190: CRM automation — plan columns, account settings, deal/contact automation
-- rules (#29), their execution log, and the event queue that feeds them.
--
-- Additive and idempotent: safe to run more than once. Every row belongs to
-- the account owner (user_id = owner id). Server-only tables: RLS on with no
-- policies, no anon/authenticated grants (the app uses the service role behind
-- requireMemberAccess 'crm_automation'), like 100 / 160 / 170.
--
-- The app tolerates this migration (and 191–193) not being applied yet: the
-- automation pages show a "being set up" state and the hooks do nothing.
--
-- Plan columns (lib/crm-automation/plan-fields.ts):
--                          Free   Starter  Pro    Business
--   allow_deal_automation  false  true     true   true      #29 rules
--   max_automation_rules   0      10       50     -1        -1 = unlimited
--   allow_lead_assignment  false  true     true   true      #30
--   allow_noreply_alerts   false  true     true   true      #31
--   allow_sequences        false  false    true   true      #32
--   max_sequences          0      0        20     -1
--   allow_routing_rules    false  false    true   true      #33
--   allow_shifts           false  false    false  true      #106 shifts + on-shift only
--   allow_team_chat        false  false    false  true      #106 team chat
-- Other (custom) plans get the Starter values on the first run only; a re-run
-- never overwrites what an admin changed afterwards. New plans default to off.
-- ============================================================================

-- ── Plans ────────────────────────────────────────────────────────────────────
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_deal_automation boolean;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_automation_rules  integer;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_lead_assignment boolean;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_noreply_alerts  boolean;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_sequences       boolean;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_sequences         integer;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_routing_rules   boolean;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_shifts          boolean;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_team_chat       boolean;

-- Seed only rows that have never been seeded (allow_deal_automation still NULL).
UPDATE public.plans SET allow_deal_automation = false, max_automation_rules = 0, allow_lead_assignment = false,
  allow_noreply_alerts = false, allow_sequences = false, max_sequences = 0, allow_routing_rules = false,
  allow_shifts = false, allow_team_chat = false
WHERE allow_deal_automation IS NULL AND name ILIKE 'free';

UPDATE public.plans SET allow_deal_automation = true, max_automation_rules = 10, allow_lead_assignment = true,
  allow_noreply_alerts = true, allow_sequences = false, max_sequences = 0, allow_routing_rules = false,
  allow_shifts = false, allow_team_chat = false
WHERE allow_deal_automation IS NULL AND name ILIKE 'starter';

UPDATE public.plans SET allow_deal_automation = true, max_automation_rules = 50, allow_lead_assignment = true,
  allow_noreply_alerts = true, allow_sequences = true, max_sequences = 20, allow_routing_rules = true,
  allow_shifts = false, allow_team_chat = false
WHERE allow_deal_automation IS NULL AND name ILIKE 'pro';

UPDATE public.plans SET allow_deal_automation = true, max_automation_rules = -1, allow_lead_assignment = true,
  allow_noreply_alerts = true, allow_sequences = true, max_sequences = -1, allow_routing_rules = true,
  allow_shifts = true, allow_team_chat = true
WHERE allow_deal_automation IS NULL AND name ILIKE 'business';

-- Any other plan: Starter values.
UPDATE public.plans SET allow_deal_automation = true, max_automation_rules = 10, allow_lead_assignment = true,
  allow_noreply_alerts = true, allow_sequences = false, max_sequences = 0, allow_routing_rules = false,
  allow_shifts = false, allow_team_chat = false
WHERE allow_deal_automation IS NULL;

-- Columns another run (or an older partial run) left empty.
UPDATE public.plans SET
  max_automation_rules  = COALESCE(max_automation_rules, 0),
  allow_lead_assignment = COALESCE(allow_lead_assignment, false),
  allow_noreply_alerts  = COALESCE(allow_noreply_alerts, false),
  allow_sequences       = COALESCE(allow_sequences, false),
  max_sequences         = COALESCE(max_sequences, 0),
  allow_routing_rules   = COALESCE(allow_routing_rules, false),
  allow_shifts          = COALESCE(allow_shifts, false),
  allow_team_chat       = COALESCE(allow_team_chat, false)
WHERE max_automation_rules IS NULL OR allow_lead_assignment IS NULL OR allow_noreply_alerts IS NULL OR allow_sequences IS NULL
   OR max_sequences IS NULL OR allow_routing_rules IS NULL OR allow_shifts IS NULL OR allow_team_chat IS NULL;

ALTER TABLE public.plans ALTER COLUMN allow_deal_automation SET DEFAULT false;
ALTER TABLE public.plans ALTER COLUMN max_automation_rules  SET DEFAULT 0;
ALTER TABLE public.plans ALTER COLUMN allow_lead_assignment SET DEFAULT false;
ALTER TABLE public.plans ALTER COLUMN allow_noreply_alerts  SET DEFAULT false;
ALTER TABLE public.plans ALTER COLUMN allow_sequences       SET DEFAULT false;
ALTER TABLE public.plans ALTER COLUMN max_sequences         SET DEFAULT 0;
ALTER TABLE public.plans ALTER COLUMN allow_routing_rules   SET DEFAULT false;
ALTER TABLE public.plans ALTER COLUMN allow_shifts          SET DEFAULT false;
ALTER TABLE public.plans ALTER COLUMN allow_team_chat       SET DEFAULT false;

-- ── Account settings (lead assignment #30, no-reply alerts #31) ──────────────
CREATE TABLE IF NOT EXISTS public.crm_automation_settings (
  user_id                 uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  -- Lead assignment
  assign_enabled          boolean     NOT NULL DEFAULT false,
  assign_strategy         text        NOT NULL DEFAULT 'round_robin' CHECK (assign_strategy IN ('round_robin', 'load')),
  assign_pool             uuid[]      NOT NULL DEFAULT '{}',   -- empty = every active person of the account
  assign_conversations    boolean     NOT NULL DEFAULT true,   -- unassigned inbox conversations
  assign_deals            boolean     NOT NULL DEFAULT true,   -- new deals created without an owner
  respect_availability    boolean     NOT NULL DEFAULT true,   -- skip members set to "away"
  respect_shifts          boolean     NOT NULL DEFAULT true,   -- Business: only members on shift now
  reassign_on_leave       boolean     NOT NULL DEFAULT true,   -- a removed / suspended member's open work moves on
  rr_cursor               uuid,                                -- last member picked by round-robin
  -- No-reply alerts
  noreply_enabled         boolean     NOT NULL DEFAULT false,
  noreply_minutes         integer     NOT NULL DEFAULT 15 CHECK (noreply_minutes BETWEEN 1 AND 10080),
  escalate_enabled        boolean     NOT NULL DEFAULT true,
  escalate_minutes        integer     NOT NULL DEFAULT 30 CHECK (escalate_minutes BETWEEN 1 AND 10080),
  escalate_to             uuid        REFERENCES public.users(id) ON DELETE SET NULL, -- NULL = account owner
  noreply_business_hours  boolean     NOT NULL DEFAULT true,
  business_hours          jsonb,      -- { timezone, days: [{open,start,end} × 7, Sunday first] } (lib/crm-support/sla.ts shape)
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_automation_settings_escalate ON public.crm_automation_settings (escalate_to) WHERE escalate_to IS NOT NULL;

-- ── Rules (#29) ──────────────────────────────────────────────────────────────
-- trigger_config: { pipeline_id?, stage_id?, from_stage_id?, days?, lifecycle?, tag?, scope? }
-- conditions:     [{ field, op, value }]   (lib/crm-automation/logic.ts)
-- actions:        [{ type, ... }]          (≤ 10)
CREATE TABLE IF NOT EXISTS public.crm_automation_rules (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name            text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  is_active       boolean     NOT NULL DEFAULT true,
  trigger         text        NOT NULL CHECK (trigger IN (
                    'deal_created', 'deal_stage_entered', 'deal_stage_exited', 'deal_won', 'deal_lost', 'deal_idle',
                    'lifecycle_changed', 'tag_added', 'task_overdue', 'customer_no_reply')),
  trigger_config  jsonb       NOT NULL DEFAULT '{}'::jsonb,
  conditions      jsonb       NOT NULL DEFAULT '[]'::jsonb,
  actions         jsonb       NOT NULL DEFAULT '[]'::jsonb,
  run_count       integer     NOT NULL DEFAULT 0,
  last_run_at     timestamptz,
  created_by      uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_automation_rules_user ON public.crm_automation_rules (user_id, is_active, trigger);
CREATE INDEX IF NOT EXISTS idx_crm_automation_rules_created_by ON public.crm_automation_rules (created_by) WHERE created_by IS NOT NULL;
-- Time triggers (deal idle, task overdue, no reply) are scanned oldest-scanned first.
ALTER TABLE public.crm_automation_rules ADD COLUMN IF NOT EXISTS scanned_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_crm_automation_rules_scan ON public.crm_automation_rules (scanned_at NULLS FIRST)
  WHERE is_active AND trigger IN ('deal_idle', 'task_overdue', 'customer_no_reply');

-- ── Execution log (one row per rule run) ─────────────────────────────────────
-- detail: [{ type, ok, code?, info? }] one per action. dedupe_key stops a
-- time-based trigger (idle N days, overdue task, no reply) firing twice for the
-- same thing.
CREATE TABLE IF NOT EXISTS public.crm_automation_runs (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  rule_id     uuid        NOT NULL REFERENCES public.crm_automation_rules(id) ON DELETE CASCADE,
  trigger     text        NOT NULL,
  deal_id     uuid        REFERENCES public.crm_deals(id) ON DELETE SET NULL,
  contact_id  uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  task_id     uuid        REFERENCES public.crm_tasks(id) ON DELETE SET NULL,
  status      text        NOT NULL CHECK (status IN ('success', 'partial', 'failed', 'skipped')),
  detail      jsonb       NOT NULL DEFAULT '[]'::jsonb,
  error       text        CHECK (error IS NULL OR char_length(error) <= 500),
  dedupe_key  text        CHECK (dedupe_key IS NULL OR char_length(dedupe_key) <= 200),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_automation_runs_rule ON public.crm_automation_runs (rule_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_automation_runs_user ON public.crm_automation_runs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_automation_runs_deal ON public.crm_automation_runs (deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_automation_runs_contact ON public.crm_automation_runs (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_automation_runs_task ON public.crm_automation_runs (task_id) WHERE task_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_automation_runs_dedupe ON public.crm_automation_runs (rule_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

-- ── Event queue ──────────────────────────────────────────────────────────────
-- Written by the triggers below whatever changed the row (dashboard, public
-- API, bots, imports, connectors); read by the every-minute runner
-- (lib/crm-automation/cron.ts), which marks rows processed and deletes them
-- after 7 days.
CREATE TABLE IF NOT EXISTS public.crm_automation_events (
  id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind          text        NOT NULL CHECK (kind IN ('deal_created', 'deal_stage_changed', 'deal_won', 'deal_lost', 'lifecycle_changed', 'tag_added')),
  deal_id       uuid,       -- no FK: the event outlives a deleted deal (the runner skips it)
  contact_id    uuid,
  data          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz,
  attempts      integer     NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_crm_automation_events_pending ON public.crm_automation_events (created_at) WHERE processed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_crm_automation_events_user ON public.crm_automation_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_automation_events_processed ON public.crm_automation_events (processed_at) WHERE processed_at IS NOT NULL;

-- Whether this account has anything listening (keeps the queue empty otherwise).
-- (plpgsql: crm_sequence_enrollments comes with 192 and may not exist yet.)
CREATE OR REPLACE FUNCTION public.crm_automation_listening(p_user uuid, p_kind text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.crm_automation_rules r
    WHERE r.user_id = p_user AND r.is_active
      AND r.trigger = ANY (CASE p_kind
        WHEN 'deal_stage_changed' THEN ARRAY['deal_stage_entered', 'deal_stage_exited']
        ELSE ARRAY[p_kind] END)
  ) THEN
    RETURN true;
  END IF;
  -- Won / lost deals also stop follow-up sequences (#32).
  IF p_kind IN ('deal_won', 'deal_lost') AND to_regclass('public.crm_sequence_enrollments') IS NOT NULL THEN
    RETURN EXISTS (SELECT 1 FROM public.crm_sequence_enrollments e WHERE e.user_id = p_user AND e.status = 'active');
  END IF;
  RETURN false;
END $$;

-- Deals: created / stage changed / won / lost. Never fails the deal write.
CREATE OR REPLACE FUNCTION public.crm_automation_deal_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  BEGIN
    IF TG_OP = 'INSERT' THEN
      IF public.crm_automation_listening(NEW.user_id, 'deal_created') OR (NEW.owner_member_id IS NULL AND EXISTS (
        SELECT 1 FROM public.crm_automation_settings s WHERE s.user_id = NEW.user_id AND s.assign_enabled AND s.assign_deals
      )) THEN
        INSERT INTO public.crm_automation_events (user_id, kind, deal_id, contact_id, data)
        VALUES (NEW.user_id, 'deal_created', NEW.id, NEW.contact_id,
                jsonb_build_object('pipeline_id', NEW.pipeline_id, 'stage_id', NEW.stage_id, 'owner_member_id', NEW.owner_member_id));
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.stage_id IS DISTINCT FROM OLD.stage_id AND public.crm_automation_listening(NEW.user_id, 'deal_stage_changed') THEN
      INSERT INTO public.crm_automation_events (user_id, kind, deal_id, contact_id, data)
      VALUES (NEW.user_id, 'deal_stage_changed', NEW.id, NEW.contact_id,
              jsonb_build_object('from_stage_id', OLD.stage_id, 'to_stage_id', NEW.stage_id,
                                 'from_pipeline_id', OLD.pipeline_id, 'to_pipeline_id', NEW.pipeline_id));
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('won', 'lost')
       AND public.crm_automation_listening(NEW.user_id, 'deal_' || NEW.status) THEN
      INSERT INTO public.crm_automation_events (user_id, kind, deal_id, contact_id, data)
      VALUES (NEW.user_id, 'deal_' || NEW.status, NEW.id, NEW.contact_id, jsonb_build_object('from_status', OLD.status));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'crm_automation_deal_event: %', SQLERRM;
  END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_crm_automation_deal_insert ON public.crm_deals;
CREATE TRIGGER trg_crm_automation_deal_insert AFTER INSERT ON public.crm_deals
  FOR EACH ROW EXECUTE FUNCTION public.crm_automation_deal_event();
DROP TRIGGER IF EXISTS trg_crm_automation_deal_update ON public.crm_deals;
CREATE TRIGGER trg_crm_automation_deal_update AFTER UPDATE OF stage_id, status ON public.crm_deals
  FOR EACH ROW EXECUTE FUNCTION public.crm_automation_deal_event();

-- Contacts: lifecycle stage changed / tags added.
CREATE OR REPLACE FUNCTION public.crm_automation_contact_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  added text[];
BEGIN
  BEGIN
    IF NEW.lifecycle_stage IS DISTINCT FROM OLD.lifecycle_stage AND public.crm_automation_listening(NEW.user_id, 'lifecycle_changed') THEN
      INSERT INTO public.crm_automation_events (user_id, kind, contact_id, data)
      VALUES (NEW.user_id, 'lifecycle_changed', NEW.id, jsonb_build_object('from', OLD.lifecycle_stage, 'to', NEW.lifecycle_stage));
    END IF;
    IF NEW.tags IS DISTINCT FROM OLD.tags THEN
      SELECT array_agg(t) INTO added FROM unnest(COALESCE(NEW.tags, '{}'::text[])) AS t
       WHERE NOT (t = ANY (COALESCE(OLD.tags, '{}'::text[])));
      IF added IS NOT NULL AND array_length(added, 1) > 0 AND public.crm_automation_listening(NEW.user_id, 'tag_added') THEN
        INSERT INTO public.crm_automation_events (user_id, kind, contact_id, data)
        VALUES (NEW.user_id, 'tag_added', NEW.id, jsonb_build_object('tags', to_jsonb(added[1:20])));
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'crm_automation_contact_event: %', SQLERRM;
  END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_crm_automation_contact_update ON public.contacts;
CREATE TRIGGER trg_crm_automation_contact_update AFTER UPDATE OF lifecycle_stage, tags ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.crm_automation_contact_event();

-- ── RLS: server (service role) only ──────────────────────────────────────────
ALTER TABLE public.crm_automation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_automation_rules    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_automation_runs     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_automation_events   ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.crm_automation_settings, public.crm_automation_rules, public.crm_automation_runs, public.crm_automation_events FROM anon, authenticated;
GRANT ALL ON TABLE public.crm_automation_settings, public.crm_automation_rules, public.crm_automation_runs, public.crm_automation_events TO service_role;
REVOKE ALL ON FUNCTION public.crm_automation_listening(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_automation_listening(uuid, text) TO service_role;
