-- 280: CRM journeys — visual customer journey builder (roadmap #114) and the
-- sandbox / test mode for journeys, automation flows and chatbots (#125).
-- Additive and idempotent: safe to re-run.
--
-- Every row belongs to the account owner (user_id = owner id). All tables are
-- server-only (RLS on, no anon/authenticated grants) like 170/183: the app reads
-- and writes them with the service role behind requireMemberAccess('journeys').
--
-- The application tolerates this migration not being applied yet: the journey
-- pages show a "being set up" state, the cron and the inbound hook do nothing.
--
-- Versioning: a journey is edited as a draft (journeys.draft_graph). Publishing
-- copies the draft into journey_versions (version n+1). New enrolments start on
-- the latest published version; running enrolments stay on the version they
-- started on (journey_enrolments.version) until they finish.

-- ── Journeys ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.journeys (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name               text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  description        text        CHECK (description IS NULL OR char_length(description) <= 1000),
  status             text        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused', 'archived')),
  template           text,
  draft_graph        jsonb       NOT NULL DEFAULT '{"nodes":[],"edges":[]}'::jsonb,
  draft_updated_at   timestamptz NOT NULL DEFAULT now(),
  published_version  integer     NOT NULL DEFAULT 0,
  -- Entry trigger of the published version (denormalised for the trigger lookup).
  trigger_type       text,
  trigger_config     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  -- Polling cursor for deal-stage / order-paid triggers (set when published).
  trigger_cursor     timestamptz,
  -- Enrolment limits, re-entry, frequency caps, number to send from.
  settings           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  enrolled_total     integer     NOT NULL DEFAULT 0,
  converted_total    integer     NOT NULL DEFAULT 0,
  created_by         uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS journeys_user_idx       ON public.journeys (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS journeys_trigger_idx    ON public.journeys (trigger_type) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS journeys_created_by_idx ON public.journeys (created_by) WHERE created_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.journey_versions (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  journey_id     uuid        NOT NULL REFERENCES public.journeys(id) ON DELETE CASCADE,
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  version        integer     NOT NULL CHECK (version >= 1),
  graph          jsonb       NOT NULL,
  trigger_type   text        NOT NULL,
  trigger_config jsonb       NOT NULL DEFAULT '{}'::jsonb,
  note           text        CHECK (note IS NULL OR char_length(note) <= 300),
  published_by   uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  published_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (journey_id, version)
);
CREATE INDEX IF NOT EXISTS journey_versions_user_idx ON public.journey_versions (user_id);
CREATE INDEX IF NOT EXISTS journey_versions_by_idx   ON public.journey_versions (published_by) WHERE published_by IS NOT NULL;

-- ── Enrolments (one contact going through one journey version) ───────────────
CREATE TABLE IF NOT EXISTS public.journey_enrolments (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  journey_id     uuid        NOT NULL REFERENCES public.journeys(id) ON DELETE CASCADE,
  version        integer     NOT NULL,
  contact_id     uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  phone          text,
  status         text        NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active', 'waiting', 'completed', 'converted', 'exited', 'failed', 'cancelled')),
  current_node   text,
  -- waiting: until this instant (duration / time window / timeout of an event wait)…
  wait_until     timestamptz,
  -- …or until this event happens ('reply', 'api:<name>', 'order_paid', 'deal_won', 'tag:<tag>').
  wait_event     text,
  waiting_since  timestamptz,
  vars           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  path           text[]      NOT NULL DEFAULT ARRAY[]::text[],
  trigger_source text,
  last_error     text,
  steps          integer     NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  goal_checked_at timestamptz,
  entered_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz
);
CREATE INDEX IF NOT EXISTS journey_enrolments_due_idx     ON public.journey_enrolments (wait_until) WHERE status IN ('active', 'waiting');
CREATE INDEX IF NOT EXISTS journey_enrolments_journey_idx ON public.journey_enrolments (journey_id, status, current_node);
CREATE INDEX IF NOT EXISTS journey_enrolments_contact_idx ON public.journey_enrolments (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS journey_enrolments_event_idx   ON public.journey_enrolments (user_id, phone) WHERE status = 'waiting' AND wait_event IS NOT NULL;
CREATE INDEX IF NOT EXISTS journey_enrolments_user_idx    ON public.journey_enrolments (user_id, entered_at DESC);

-- Per node and version: how many enrolments entered / converted after passing / exited / failed.
-- "Waiting" is live: COUNT(*) of waiting enrolments on the node.
CREATE TABLE IF NOT EXISTS public.journey_node_stats (
  journey_id  uuid    NOT NULL REFERENCES public.journeys(id) ON DELETE CASCADE,
  user_id     uuid    NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  version     integer NOT NULL,
  node_id     text    NOT NULL,
  entered     integer NOT NULL DEFAULT 0,
  converted   integer NOT NULL DEFAULT 0,
  exited      integer NOT NULL DEFAULT 0,
  failed      integer NOT NULL DEFAULT 0,
  PRIMARY KEY (journey_id, version, node_id)
);
CREATE INDEX IF NOT EXISTS journey_node_stats_user_idx ON public.journey_node_stats (user_id);

CREATE OR REPLACE FUNCTION public.journey_bump_stat(p_journey uuid, p_user uuid, p_version integer, p_nodes text[], p_field text, p_n integer DEFAULT 1)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_field NOT IN ('entered', 'converted', 'exited', 'failed') THEN RETURN; END IF;
  INSERT INTO public.journey_node_stats (journey_id, user_id, version, node_id)
    SELECT p_journey, p_user, p_version, n FROM unnest(p_nodes) AS n
  ON CONFLICT (journey_id, version, node_id) DO NOTHING;
  EXECUTE format('UPDATE public.journey_node_stats SET %I = %I + $1 WHERE journey_id = $2 AND version = $3 AND node_id = ANY($4)', p_field, p_field)
    USING p_n, p_journey, p_version, p_nodes;
END $$;
REVOKE ALL ON FUNCTION public.journey_bump_stat(uuid, uuid, integer, text[], text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.journey_bump_stat(uuid, uuid, integer, text[], text, integer) TO service_role;

-- Step trace of each enrolment (sends, waits, branches, errors). Kept 60 days.
CREATE TABLE IF NOT EXISTS public.journey_events (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  journey_id    uuid        NOT NULL REFERENCES public.journeys(id) ON DELETE CASCADE,
  enrolment_id  uuid        REFERENCES public.journey_enrolments(id) ON DELETE CASCADE,
  contact_id    uuid,       -- contacts.id (no FK: the trace outlives a deleted contact)
  node_id       text,
  kind          text        NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 40),
  detail        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS journey_events_enrolment_idx ON public.journey_events (enrolment_id, created_at);
CREATE INDEX IF NOT EXISTS journey_events_journey_idx   ON public.journey_events (journey_id, created_at DESC);
CREATE INDEX IF NOT EXISTS journey_events_user_idx      ON public.journey_events (user_id, created_at DESC);
-- Frequency caps count the sends of a contact across every journey.
CREATE INDEX IF NOT EXISTS journey_events_sends_idx     ON public.journey_events (user_id, contact_id, created_at DESC) WHERE kind = 'send';

-- Contacts already seen by a polled trigger (segment entered, tag added, date field),
-- so each entry enrols once. `key` = '' for segment/tag, the date for date fields.
CREATE TABLE IF NOT EXISTS public.journey_seen (
  journey_id  uuid        NOT NULL REFERENCES public.journeys(id) ON DELETE CASCADE,
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id  uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  key         text        NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (journey_id, contact_id, key)
);
CREATE INDEX IF NOT EXISTS journey_seen_user_idx    ON public.journey_seen (user_id);
CREATE INDEX IF NOT EXISTS journey_seen_contact_idx ON public.journey_seen (contact_id);

-- Account-wide journey settings: frequency caps across journeys, quiet hours.
CREATE TABLE IF NOT EXISTS public.journey_settings (
  user_id                  uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  max_sends_contact_day    integer     NOT NULL DEFAULT 3  CHECK (max_sends_contact_day BETWEEN 0 AND 50),
  max_sends_contact_week   integer     NOT NULL DEFAULT 10 CHECK (max_sends_contact_week BETWEEN 0 AND 200),
  respect_quiet_hours      boolean     NOT NULL DEFAULT true,
  respect_budget           boolean     NOT NULL DEFAULT true,
  instance_id              uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  webhook_secret           text,       -- signs "call webhook" requests (X-Wabek-Signature)
  updated_at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS journey_settings_instance_idx ON public.journey_settings (instance_id) WHERE instance_id IS NOT NULL;

-- ── Sandbox (#125) ────────────────────────────────────────────────────────────
-- A saved test case: a simulated contact, a script (inbound messages, events,
-- fast-forwards) and assertions, against a journey, automation flow or chatbot.
CREATE TABLE IF NOT EXISTS public.sandbox_test_cases (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  target_type  text        NOT NULL CHECK (target_type IN ('journey', 'automation', 'chatbot')),
  target_id    uuid        NOT NULL,
  name         text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  contact      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  script       jsonb       NOT NULL DEFAULT '[]'::jsonb,
  assertions   jsonb       NOT NULL DEFAULT '[]'::jsonb,
  last_run_at  timestamptz,
  last_passed  boolean,
  last_result  jsonb,
  created_by   uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sandbox_test_cases_target_idx ON public.sandbox_test_cases (user_id, target_type, target_id);
CREATE INDEX IF NOT EXISTS sandbox_test_cases_by_idx     ON public.sandbox_test_cases (created_by) WHERE created_by IS NOT NULL;

-- "Test send to my own number": one row per real message (rate limit + audit).
CREATE TABLE IF NOT EXISTS public.sandbox_test_sends (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  sent_by     uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  phone       text        NOT NULL,
  target_type text,
  target_id   uuid,
  node_id     text,
  ok          boolean     NOT NULL DEFAULT false,
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sandbox_test_sends_user_idx ON public.sandbox_test_sends (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sandbox_test_sends_by_idx   ON public.sandbox_test_sends (sent_by) WHERE sent_by IS NOT NULL;

-- ── RLS: server (service role) only ──────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['journeys', 'journey_versions', 'journey_enrolments', 'journey_node_stats', 'journey_events',
                           'journey_seen', 'journey_settings', 'sandbox_test_cases', 'sandbox_test_sends'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
