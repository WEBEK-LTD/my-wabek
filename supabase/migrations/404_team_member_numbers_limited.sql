-- 404: A team member limited to some numbers stays limited when those numbers
-- are gone. Additive and idempotent: safe to run more than once.
--
-- The limit was nothing but the rows of team_member_instances, and no rows
-- meant "all numbers". The rows go away with the number (ON DELETE CASCADE), so
-- deleting the only number of a member opened every other number to them.
-- numbers_limited stores the choice itself: with it on, no rows means no number.

ALTER TABLE public.team_members
  ADD COLUMN IF NOT EXISTS numbers_limited boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.team_members.numbers_limited IS
  'The member may use only the numbers in team_member_instances (none, when no row is left). false: all numbers.';

-- Members who have chosen numbers today, and open invitations that name some.
UPDATE public.team_members tm
SET numbers_limited = true
WHERE NOT tm.numbers_limited
  AND (
    EXISTS (SELECT 1 FROM public.team_member_instances tmi WHERE tmi.member_user_id = tm.user_id)
    OR (tm.status = 'pending'
        AND CASE WHEN jsonb_typeof(tm.permissions -> 'instances') = 'array'
                 THEN jsonb_array_length(tm.permissions -> 'instances') > 0
                 ELSE false END)
  );

NOTIFY pgrst, 'reload schema';
