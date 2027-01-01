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
