-- 400: Push tokens remember the sign-in they belong to (additive, idempotent,
-- safe to re-run).
--
-- A phone kept getting notifications with customers' names and messages after
-- its session was ended from another device: the token did not say which
-- session it came from, so nothing could remove it. The app writes session_id
-- (public.auth_sessions.id) when it registers; ending the session deletes the
-- token (lib/push-tokens.ts).
--
-- No foreign key: sessions are only marked revoked, and an install that was
-- registered before this has no session until the app starts again.

ALTER TABLE public.mobile_push_tokens ADD COLUMN IF NOT EXISTS session_id uuid;

CREATE INDEX IF NOT EXISTS mobile_push_tokens_session_idx
  ON public.mobile_push_tokens (session_id) WHERE session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS mobile_push_tokens_member_idx
  ON public.mobile_push_tokens (actual_user_id) WHERE actual_user_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
