-- Sign-up, sign-in and setup guide.
--
-- 1. users.phone_verified: the number this person proved with a code. Two-step
--    codes go by WhatsApp only to that number (else by e-mail), so a typing
--    mistake at sign-up no longer sends them to a stranger. People who use
--    two-step verification today keep getting their codes where they do now.
-- 2. otp_pending.attempt_id / signup: signing up again for an address that was
--    never confirmed, with another password, gets its own code; what that person
--    typed (password hash, name, phone) counts once this code is entered.
-- 3. use_reseller_invite: checks and counts one use of an invitation in one step.
-- 4. academy_set_lesson: marks one lesson without losing another one marked at
--    the same moment.
--
-- Additive and idempotent.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'phone_verified') THEN
    ALTER TABLE public.users ADD COLUMN phone_verified text;
    UPDATE public.users SET phone_verified = phone WHERE otp_mode IN ('always', 'new_device') AND phone IS NOT NULL;
  END IF;
END $$;

ALTER TABLE public.otp_pending ADD COLUMN IF NOT EXISTS attempt_id uuid;
ALTER TABLE public.otp_pending ADD COLUMN IF NOT EXISTS signup jsonb;
CREATE INDEX IF NOT EXISTS idx_otp_pending_attempt ON public.otp_pending (attempt_id) WHERE attempt_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.use_reseller_invite(p_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH used AS (
    UPDATE reseller_invites SET use_count = COALESCE(use_count, 0) + 1
     WHERE id = p_id AND is_active AND (expires_at IS NULL OR expires_at > now())
       AND (COALESCE(max_uses, 0) = 0 OR COALESCE(use_count, 0) < max_uses)
    RETURNING 1
  ) SELECT EXISTS (SELECT 1 FROM used)
$$;

CREATE OR REPLACE FUNCTION public.academy_set_lesson(p_user_id uuid, p_course_id uuid, p_lesson_id uuid, p_done boolean)
RETURNS uuid[] LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE academy_progress
     SET completed_lessons = CASE WHEN p_done THEN array_append(array_remove(completed_lessons, p_lesson_id), p_lesson_id)
                                  ELSE array_remove(completed_lessons, p_lesson_id) END,
         updated_at = now()
   WHERE user_id = p_user_id AND course_id = p_course_id
  RETURNING completed_lessons
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.use_reseller_invite(uuid)', 'public.academy_set_lesson(uuid, uuid, uuid, boolean)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
