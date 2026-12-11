-- 336 — Branch scope for quotes (crm/gaps #3, insights-b2b #98).
--
-- Deals, contacts, orders and appointments carry branch_id (migration 231);
-- quotes did not, so a member assigned to branches saw every quote. A quote
-- takes the branch of its customer (contacts.branch_id): set by trigger on
-- insert and whenever contact_id changes (no app change needed), backfilled
-- once here. Quotes without a customer stay without a branch (hidden from
-- branch-restricted members, as deals / orders without a branch are).
--
-- Idempotent. RLS on quotes is unchanged (server-only, migration 180).

ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.crm_branches(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS quotes_user_branch_idx ON public.quotes (user_id, branch_id) WHERE branch_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.quotes_set_branch()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.contact_id IS NULL THEN
    NEW.branch_id := NULL;
  ELSIF TG_OP = 'INSERT' OR NEW.contact_id IS DISTINCT FROM OLD.contact_id OR NEW.branch_id IS NULL THEN
    SELECT c.branch_id INTO NEW.branch_id FROM contacts c WHERE c.id = NEW.contact_id AND c.user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.quotes_set_branch() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS quotes_set_branch ON public.quotes;
CREATE TRIGGER quotes_set_branch BEFORE INSERT OR UPDATE OF contact_id ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION public.quotes_set_branch();

-- Backfill (only rows still without a branch).
UPDATE public.quotes q SET branch_id = c.branch_id
  FROM public.contacts c
 WHERE q.branch_id IS NULL AND q.contact_id = c.id AND c.user_id = q.user_id AND c.branch_id IS NOT NULL;
