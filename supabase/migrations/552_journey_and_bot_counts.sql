-- 552: Journeys and bots — real counts, and a job queue that serves every account.
-- Additive and idempotent: safe to re-run.
--
-- The API returns at most 1,000 rows per answer, so numbers counted in the code
-- stopped there. Counters that were read and written back lost runs that happened
-- at the same moment. And the 25 oldest bot jobs were taken for the whole platform,
-- so one busy account held up the others.

-- Why a journey is paused: 'plan' when its plan ended (lib/journeys/runtime.ts); NULL when a person paused it.
ALTER TABLE public.journeys ADD COLUMN IF NOT EXISTS paused_reason text;

-- Contacts of one version by status; the waiting ones by the step they wait at.
CREATE OR REPLACE FUNCTION public.journey_counts(p_user uuid, p_journey uuid, p_version integer)
RETURNS TABLE (status text, node_id text, n bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT e.status, CASE WHEN e.status = 'waiting' THEN e.current_node END, count(*)
    FROM journey_enrolments e
   WHERE e.user_id = p_user AND e.journey_id = p_journey AND e.version = p_version
   GROUP BY 1, 2
$$;

-- Contacts who are in the journeys of an account now.
CREATE OR REPLACE FUNCTION public.journey_active_counts(p_user uuid)
RETURNS TABLE (journey_id uuid, n bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT e.journey_id, count(*) FROM journey_enrolments e
   WHERE e.user_id = p_user AND e.status IN ('active', 'waiting')
   GROUP BY 1
$$;

-- One more run of an automation flow or chatbot, one more answer to a WhatsApp Flow.
CREATE OR REPLACE FUNCTION public.bot_count_run(p_kind text, p_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_kind = 'automation' THEN UPDATE automation_flows SET trigger_count = COALESCE(trigger_count, 0) + 1 WHERE id = p_id;
  ELSIF p_kind = 'chatbot' THEN UPDATE chatbot_flows SET trigger_count = COALESCE(trigger_count, 0) + 1 WHERE id = p_id;
  ELSIF p_kind = 'wa_flow' THEN UPDATE wa_flows SET responses_count = COALESCE(responses_count, 0) + 1 WHERE id = p_id;
  END IF;
END $$;

-- Bot jobs that are due by p_until. Accounts take turns, the oldest job of each one first.
CREATE OR REPLACE FUNCTION public.bot_jobs_due(p_until timestamptz, p_limit integer DEFAULT 25)
RETURNS TABLE (id uuid, user_id uuid, instance_id uuid, kind text, payload jsonb, run_at timestamptz, attempts integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT t.id, t.user_id, t.instance_id, t.kind, t.payload, t.run_at, t.attempts
    FROM (SELECT b.*, row_number() OVER (PARTITION BY b.user_id ORDER BY b.run_at) AS turn
            FROM bot_scheduled_jobs b WHERE b.status = 'pending' AND b.run_at <= p_until) t
   ORDER BY t.turn, t.run_at
   LIMIT p_limit
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['journey_counts(uuid, uuid, integer)', 'journey_active_counts(uuid)', 'bot_count_run(text, uuid)', 'bot_jobs_due(timestamptz, integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
