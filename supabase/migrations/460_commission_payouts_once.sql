-- 460: Commission payouts — the same deal is paid to a member once.
--
-- A statement covers a whole month and can be paid in parts: the deals won after
-- the first payout are paid with the next one. So two payouts may have the same
-- period (the unique index on it goes), but no deal may be in two payouts of one
-- member. The trigger refuses that, also for two clicks at the same moment.
-- Payouts recorded before are not changed. Idempotent.

DROP INDEX IF EXISTS public.uq_commission_payouts_period;
CREATE INDEX IF NOT EXISTS idx_commission_payouts_user_member ON public.commission_payouts (user_id, member_id, paid_at);

CREATE OR REPLACE FUNCTION public.commission_payouts_once()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- One payout of a member at a time: the second waits, then sees the first.
  PERFORM pg_advisory_xact_lock(hashtextextended('commission_payout:' || NEW.user_id::text || ':' || NEW.member_id::text, 0));
  IF EXISTS (
    SELECT 1
      FROM commission_payouts p
     CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.lines) = 'array' THEN p.lines ELSE '[]'::jsonb END) paid(line)
      JOIN jsonb_array_elements(CASE WHEN jsonb_typeof(NEW.lines) = 'array' THEN NEW.lines ELSE '[]'::jsonb END) added(line)
        ON added.line->>'id' = paid.line->>'id'
     WHERE p.user_id = NEW.user_id AND p.member_id = NEW.member_id AND p.id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'duplicate commission: a deal of this payout is already in another payout of the member'
      USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.commission_payouts_once() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS commission_payouts_once ON public.commission_payouts;
CREATE TRIGGER commission_payouts_once BEFORE INSERT OR UPDATE OF lines, member_id ON public.commission_payouts
  FOR EACH ROW EXECUTE FUNCTION public.commission_payouts_once();

NOTIFY pgrst, 'reload schema';
