#!/bin/bash
# Migration 578: the AI waits for the team (additive, repeatable).
. /etc/wabek-db/keys.env
q() { podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -qAt "$@" 2>&1 | grep -v cgroups; }
q -c "select 'owner', tableowner from pg_tables where schemaname='public' and tablename='conversation_assignments'"
q -1 <<'SQL'
SET lock_timeout = '5s';
-- 578: the AI stops when a person of the team answers the customer. Additive and idempotent.
--
-- It answers again when the customer has waited staff_wait_minutes for a person
-- (0: only once the conversation is resolved), and from then on until the team
-- writes again. ai_resumed_at is that moment; replies of the team before it no
-- longer hold the AI back (lib/ai-crm/staff.ts).
ALTER TABLE public.ai_settings ADD COLUMN IF NOT EXISTS staff_wait_minutes integer NOT NULL DEFAULT 60;
ALTER TABLE public.conversation_assignments ADD COLUMN IF NOT EXISTS ai_resumed_at timestamptz;

DO $$ BEGIN
  ALTER TABLE public.ai_settings ADD CONSTRAINT ai_settings_staff_wait_check CHECK (staff_wait_minutes BETWEEN 0 AND 1440);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A resolved conversation is over for the team, wherever it was resolved.
CREATE OR REPLACE FUNCTION public.ai_resume_on_resolve() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.status = 'resolved' AND OLD.status IS DISTINCT FROM 'resolved' THEN NEW.ai_resumed_at := now(); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_ai_resume_on_resolve ON public.conversation_assignments;
CREATE TRIGGER trg_ai_resume_on_resolve BEFORE UPDATE OF status ON public.conversation_assignments
  FOR EACH ROW EXECUTE FUNCTION public.ai_resume_on_resolve();

NOTIFY pgrst, 'reload schema';
SQL
q -c "select 'columns', count(*) from information_schema.columns where table_schema='public' and column_name in ('staff_wait_minutes','ai_resumed_at')"
q -c "select 'trigger', count(*) from pg_trigger where tgname='trg_ai_resume_on_resolve'"
q -c "select 'ai numbers', count(*) filter (where is_enabled), min(staff_wait_minutes), max(staff_wait_minutes) from ai_settings"
q -c "explain analyze select created_at from messages where contact_id=(select contact_id from messages where direction='outbound' and contact_id is not null group by 1 order by count(*) desc limit 1) and direction='outbound' and meta->>'source' in ('live_chat') order by created_at desc limit 1" | tail -3
sleep 2; . /etc/wabek-db/keys.env; curl -s -o /dev/null -w 'rest %{http_code}\n' http://127.0.0.1:54321/rest/v1/
