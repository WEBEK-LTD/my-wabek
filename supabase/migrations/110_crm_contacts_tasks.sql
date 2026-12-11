-- 110: CRM — contacts 360°, lifecycle, typed custom fields, source, lead
-- score, duplicates/merge, saved views, tasks & reminders, notes & mentions.
-- (additive, idempotent — safe to re-run; roadmap tasks #9–#20)
--
--  * contacts: lifecycle_stage (+ history), source / source_detail (first
--    touch, kept by a trigger once set), lead_score (+ breakdown), owner_id.
--  * crm_field_definitions — typed definitions for the EXISTING custom fields
--    (contacts.variables). Values stay in contacts.variables as strings, so
--    they keep working as {key} message variables, in imports and exports.
--  * crm_saved_views — named filters / columns of the CRM contacts list.
--  * crm_tasks — tasks & reminders (assignee, priority, due/remind time,
--    linked contact / deal / conversation). deal_id has NO foreign key yet:
--    (deal_id → crm_deals from migration 100, ON DELETE SET NULL).
--  * crm_notes — internal notes on a contact or a deal, with @mentions.
--  * crm_settings — per-account lead-score rules.
--  * crm_merge_log / crm_duplicate_dismissals — merge audit + "not a duplicate".
--  * plans: allow_crm_customers (Starter+; the whole CRM stays switched by
--    allow_crm from migration 100), allow_crm_dedupe (Pro+), allow_lead_scoring
--    (Pro+), max_crm_custom_fields, max_crm_saved_views.
--
-- Runs after 100_crm_core.sql (crm_deals).
--
-- Every table is server-only (service role), like 026/030/036/042.
-- The application tolerates this migration not being applied yet: CRM
-- endpoints answer 503 { code: 'crm_not_migrated' } and the pages say so.

-- ── Contacts ────────────────────────────────────────────────────────────────
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS lifecycle_stage       text NOT NULL DEFAULT 'lead';
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS lifecycle_changed_at  timestamptz;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS source                text;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS source_detail         jsonb;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS lead_score            integer NOT NULL DEFAULT 0;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS lead_score_breakdown  jsonb;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS lead_score_updated_at timestamptz;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS owner_id              uuid REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS updated_at            timestamptz DEFAULT now();

DO $$ BEGIN
  ALTER TABLE public.contacts ADD CONSTRAINT contacts_lifecycle_stage_chk
    CHECK (lifecycle_stage IN ('lead', 'qualified', 'customer', 'repeat', 'vip', 'at_risk'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.contacts ADD CONSTRAINT contacts_source_chk
    CHECK (source IS NULL OR source IN ('manual', 'import', 'campaign_link', 'ad', 'form', 'store', 'whatsapp', 'api', 'other'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.contacts ADD CONSTRAINT contacts_lead_score_chk CHECK (lead_score BETWEEN 0 AND 100);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_contacts_user_lifecycle ON public.contacts (user_id, lifecycle_stage);
CREATE INDEX IF NOT EXISTS idx_contacts_user_source    ON public.contacts (user_id, source);
CREATE INDEX IF NOT EXISTS idx_contacts_user_score     ON public.contacts (user_id, lead_score DESC);
CREATE INDEX IF NOT EXISTS idx_contacts_owner          ON public.contacts (owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contacts_user_email     ON public.contacts (user_id, lower(email)) WHERE email IS NOT NULL AND email <> '';
CREATE INDEX IF NOT EXISTS idx_contacts_score_stale    ON public.contacts (lead_score_updated_at NULLS FIRST);

-- Source is first-touch attribution: once set it is kept, whoever writes the
-- row later (CSV re-import, API upsert, store webhook). Writers can therefore
-- always pass a source; only the first one sticks.
CREATE OR REPLACE FUNCTION public.contacts_keep_first_source()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.source IS NOT NULL THEN
    NEW.source := OLD.source;
    NEW.source_detail := OLD.source_detail;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS contacts_keep_first_source ON public.contacts;
CREATE TRIGGER contacts_keep_first_source
  BEFORE UPDATE OF source, source_detail ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.contacts_keep_first_source();

-- ── Lifecycle history ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_lifecycle_history (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id  uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  from_stage  text,
  to_stage    text        NOT NULL,
  changed_by  uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  reason      text        NOT NULL DEFAULT 'manual'
              CHECK (reason IN ('manual', 'bulk', 'api', 'merge', 'auto')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_lifecycle_contact ON public.crm_lifecycle_history (contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_lifecycle_user    ON public.crm_lifecycle_history (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_lifecycle_by      ON public.crm_lifecycle_history (changed_by) WHERE changed_by IS NOT NULL;

-- ── Typed custom fields ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_field_definitions (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  key         text        NOT NULL CHECK (key ~ '^[A-Za-z0-9_.-]{1,64}$'),
  label       text        NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
  type        text        NOT NULL DEFAULT 'text'
              CHECK (type IN ('text', 'number', 'date', 'select', 'currency', 'file')),
  options     jsonb       NOT NULL DEFAULT '[]'::jsonb,   -- select: ["Gold","Silver"]
  currency    text,                                       -- currency: ISO 4217 code
  position    integer     NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, key)
);
CREATE INDEX IF NOT EXISTS idx_crm_fields_user ON public.crm_field_definitions (user_id, position);

-- ── Saved views ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_saved_views (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_by  uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  name        text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  filters     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  sort        text        NOT NULL DEFAULT 'created_desc',
  position    integer     NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_views_user ON public.crm_saved_views (user_id, position);
CREATE INDEX IF NOT EXISTS idx_crm_views_by   ON public.crm_saved_views (created_by) WHERE created_by IS NOT NULL;

-- ── Tasks & reminders ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_tasks (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title            text        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  description      text        CHECK (description IS NULL OR char_length(description) <= 4000),
  status           text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  priority         text        NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  due_at           timestamptz,
  remind_at        timestamptz,
  reminder_sent_at timestamptz,
  assignee_id      uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_by       uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  contact_id       uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  deal_id          uuid        REFERENCES public.crm_deals(id) ON DELETE SET NULL,
  conversation_id  uuid        REFERENCES public.conversation_assignments(id) ON DELETE SET NULL,
  kind             text        NOT NULL DEFAULT 'task' CHECK (kind IN ('task', 'reminder')),
  completed_at     timestamptz,
  completed_by     uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_tasks_user_status   ON public.crm_tasks (user_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_crm_tasks_assignee      ON public.crm_tasks (assignee_id, status, due_at) WHERE assignee_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_tasks_contact       ON public.crm_tasks (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_tasks_deal          ON public.crm_tasks (deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_tasks_conversation  ON public.crm_tasks (conversation_id) WHERE conversation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_tasks_created_by    ON public.crm_tasks (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_tasks_completed_by  ON public.crm_tasks (completed_by) WHERE completed_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_tasks_due_reminders ON public.crm_tasks (remind_at)
  WHERE status = 'open' AND reminder_sent_at IS NULL AND remind_at IS NOT NULL;

-- ── Notes & mentions ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_notes (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id  uuid        REFERENCES public.contacts(id) ON DELETE CASCADE,
  deal_id     uuid        REFERENCES public.crm_deals(id) ON DELETE CASCADE,   -- deal comments
  author_id   uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  body        text        NOT NULL CHECK (char_length(body) BETWEEN 1 AND 5000),
  mentions    uuid[]      NOT NULL DEFAULT '{}',
  pinned      boolean     NOT NULL DEFAULT false,
  edited_at   timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (contact_id IS NOT NULL OR deal_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_crm_notes_contact  ON public.crm_notes (contact_id, created_at DESC) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_notes_deal     ON public.crm_notes (deal_id, created_at DESC) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_notes_user     ON public.crm_notes (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_notes_author   ON public.crm_notes (author_id) WHERE author_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_notes_mentions ON public.crm_notes USING gin (mentions);

-- deal_id foreign keys (also for tables created by an earlier run without them).
DO $$ BEGIN
  ALTER TABLE public.crm_tasks ADD CONSTRAINT crm_tasks_deal_id_fkey FOREIGN KEY (deal_id) REFERENCES public.crm_deals(id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.crm_notes ADD CONSTRAINT crm_notes_deal_id_fkey FOREIGN KEY (deal_id) REFERENCES public.crm_deals(id) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Per-account settings (lead-score rules) ─────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_settings (
  user_id     uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  scoring     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- ── Duplicates & merge ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_merge_log (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  primary_contact_id uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  merged_contact_id  uuid        NOT NULL,           -- deleted row: no FK
  merged_snapshot    jsonb       NOT NULL,
  merged_by          uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_merge_user    ON public.crm_merge_log (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_merge_primary ON public.crm_merge_log (primary_contact_id) WHERE primary_contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_merge_by      ON public.crm_merge_log (merged_by) WHERE merged_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.crm_duplicate_dismissals (
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_a   uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,  -- smaller id of the pair
  contact_b   uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, contact_a, contact_b)
);
CREATE INDEX IF NOT EXISTS idx_crm_dismiss_a ON public.crm_duplicate_dismissals (contact_a);
CREATE INDEX IF NOT EXISTS idx_crm_dismiss_b ON public.crm_duplicate_dismissals (contact_b);

-- ── Merge (one transaction) ─────────────────────────────────────────────────
-- Moves everything of p_other onto p_primary, applies p_patch (the merged
-- field values computed by lib/crm/core.ts mergePlan), logs a snapshot of
-- p_other and deletes it. Conversations on the same number are folded into
-- the primary's conversation (tasks follow).
CREATE OR REPLACE FUNCTION public.crm_merge_contacts(p_owner uuid, p_primary uuid, p_other uuid, p_by uuid, p_patch jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  snap   jsonb;
  conv   record;
  target uuid;
BEGIN
  IF p_primary = p_other THEN RAISE EXCEPTION 'crm_merge: same contact'; END IF;
  PERFORM 1 FROM contacts WHERE id = p_primary AND user_id = p_owner FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'crm_merge: contact not found'; END IF;
  SELECT to_jsonb(c) INTO snap FROM contacts c WHERE c.id = p_other AND c.user_id = p_owner FOR UPDATE;
  IF snap IS NULL THEN RAISE EXCEPTION 'crm_merge: contact not found'; END IF;

  FOR conv IN SELECT id, instance_id, last_message_at FROM conversation_assignments WHERE owner_id = p_owner AND contact_id = p_other LOOP
    target := NULL;
    SELECT id INTO target FROM conversation_assignments
     WHERE owner_id = p_owner AND contact_id = p_primary AND instance_id IS NOT DISTINCT FROM conv.instance_id
     LIMIT 1;
    IF target IS NULL THEN
      UPDATE conversation_assignments SET contact_id = p_primary WHERE id = conv.id;
    ELSE
      UPDATE crm_tasks SET conversation_id = target WHERE conversation_id = conv.id;
      UPDATE conversation_assignments
         SET last_message_at = GREATEST(last_message_at, conv.last_message_at)
       WHERE id = target;
      DELETE FROM conversation_assignments WHERE id = conv.id;
    END IF;
  END LOOP;

  UPDATE messages              SET contact_id = p_primary WHERE user_id = p_owner AND contact_id = p_other;
  UPDATE crm_tasks             SET contact_id = p_primary WHERE user_id = p_owner AND contact_id = p_other;
  UPDATE crm_notes             SET contact_id = p_primary WHERE user_id = p_owner AND contact_id = p_other;
  UPDATE crm_lifecycle_history SET contact_id = p_primary WHERE user_id = p_owner AND contact_id = p_other;
  BEGIN
    UPDATE ai_review_items SET contact_id = p_primary WHERE contact_id = p_other;
  EXCEPTION WHEN undefined_table OR undefined_column THEN NULL;
  END;

  DELETE FROM contacts WHERE id = p_other AND user_id = p_owner;

  UPDATE contacts SET
    name            = NULLIF(p_patch->>'name', ''),
    email           = NULLIF(p_patch->>'email', ''),
    tags            = COALESCE(ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_patch->'tags', '[]'::jsonb))), '{}'),
    variables       = COALESCE(p_patch->'variables', '{}'::jsonb),
    opted_out       = COALESCE((p_patch->>'opted_out')::boolean, opted_out),
    is_blocked      = COALESCE((p_patch->>'is_blocked')::boolean, is_blocked),
    lifecycle_stage = COALESCE(NULLIF(p_patch->>'lifecycle_stage', ''), lifecycle_stage),
    lead_score      = COALESCE((p_patch->>'lead_score')::integer, lead_score),
    owner_id        = NULLIF(p_patch->>'owner_id', '')::uuid,
    source          = COALESCE(source, NULLIF(p_patch->>'source', '')),
    source_detail   = CASE WHEN source IS NULL THEN p_patch->'source_detail' ELSE source_detail END,
    updated_at      = now()
  WHERE id = p_primary AND user_id = p_owner;

  INSERT INTO crm_merge_log (user_id, primary_contact_id, merged_contact_id, merged_snapshot, merged_by)
  VALUES (p_owner, p_primary, p_other, snap, p_by);
END;
$$;

REVOKE ALL ON FUNCTION public.crm_merge_contacts(uuid, uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_merge_contacts(uuid, uuid, uuid, uuid, jsonb) TO service_role;

-- ── Lockdown: server-only tables ────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_lifecycle_history', 'crm_field_definitions', 'crm_saved_views', 'crm_tasks',
                           'crm_notes', 'crm_settings', 'crm_merge_log', 'crm_duplicate_dismissals']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

-- ── Plans ───────────────────────────────────────────────────────────────────
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_crm_customers   boolean DEFAULT true;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_crm_dedupe      boolean DEFAULT true;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS allow_lead_scoring    boolean DEFAULT true;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_crm_custom_fields integer DEFAULT -1;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_crm_saved_views   integer DEFAULT -1;

-- Tier defaults (-1 = unlimited). Only the first run sets them: a later
-- run never overwrites what an admin changed in Admin → Plans.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.system_settings WHERE key = 'migration_110_plan_defaults') THEN
    UPDATE public.plans SET allow_crm_customers = false, allow_crm_dedupe = false, allow_lead_scoring = false,
                            max_crm_custom_fields = 0, max_crm_saved_views = 0
     WHERE name ILIKE 'free';
    UPDATE public.plans SET allow_crm_customers = true, allow_crm_dedupe = false, allow_lead_scoring = false,
                            max_crm_custom_fields = 10, max_crm_saved_views = 5
     WHERE name ILIKE 'starter';
    UPDATE public.plans SET allow_crm_customers = true, allow_crm_dedupe = true, allow_lead_scoring = true,
                            max_crm_custom_fields = 50, max_crm_saved_views = 25
     WHERE name ILIKE 'pro';
    UPDATE public.plans SET allow_crm_customers = true, allow_crm_dedupe = true, allow_lead_scoring = true,
                            max_crm_custom_fields = -1, max_crm_saved_views = -1
     WHERE name ILIKE 'business';
    INSERT INTO public.system_settings (key, value, updated_at)
    VALUES ('migration_110_plan_defaults', jsonb_build_object('applied_at', now()), now());
  END IF;
END $$;
