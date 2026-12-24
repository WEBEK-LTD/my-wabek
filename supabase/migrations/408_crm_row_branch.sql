-- 408: CRM — new deals, appointments, orders and quotes get a branch.
--
-- Members assigned to branches see the rows of their branches only (231), but
-- nothing ever set branch_id on deals and appointments: their lists stayed
-- empty, and a record they added was gone from it at once. A row without a
-- branch now takes, when it is added or linked to another customer:
--   1. orders: the branch of the WhatsApp number they came in on
--   2. the branch of the customer
--   3. the branch of the person who handles it (deal owner, staff member of
--      the appointment)
--   4. the branch of the person who added it
-- What a member limited to branches adds always stays in one of their
-- branches. A branch that is set is never changed.
--
-- branches_autotag (every 5 minutes) now also tags the rows whose customer got
-- a branch later. Idempotent; existing rows without a branch are tagged once here.

-- The branch of one person: the one they joined first. NULL without a branch,
-- and for a team admin in several (admins work for all of them).
CREATE OR REPLACE FUNCTION public.branch_of_member(p_user uuid, p_member uuid)
RETURNS uuid
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT CASE WHEN count(*) < 2 OR NOT EXISTS (SELECT 1 FROM team_members t WHERE t.owner_id = p_user AND t.user_id = p_member AND t.role = 'admin' AND t.status = 'active')
              THEN (array_agg(m.branch_id ORDER BY m.created_at, m.id))[1] END
    FROM crm_branch_members m
   WHERE m.user_id = p_user AND m.member_id = p_member
$$;
REVOKE ALL ON FUNCTION public.branch_of_member(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.branch_of_member(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.branch_for_row(p_user uuid, p_instance uuid, p_contact uuid, p_handler uuid, p_creator uuid)
RETURNS uuid
LANGUAGE plpgsql STABLE
SET search_path = public
AS $$
DECLARE b uuid;
BEGIN
  IF p_instance IS NOT NULL THEN
    SELECT id INTO b FROM crm_branches WHERE user_id = p_user AND instance_id = p_instance AND is_active ORDER BY position, created_at LIMIT 1;
  END IF;
  IF b IS NULL AND p_contact IS NOT NULL THEN
    SELECT branch_id INTO b FROM contacts WHERE id = p_contact AND user_id = p_user;
  END IF;
  b := COALESCE(b, branch_of_member(p_user, p_handler), branch_of_member(p_user, p_creator));
  -- A creator who is limited to branches (in one, and no team admin): one of theirs.
  IF b IS NOT NULL AND p_creator IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM crm_branch_members WHERE user_id = p_user AND member_id = p_creator AND branch_id = b)
     AND NOT EXISTS (SELECT 1 FROM team_members WHERE owner_id = p_user AND user_id = p_creator AND role = 'admin' AND status = 'active') THEN
    b := COALESCE(branch_of_member(p_user, p_creator), b);
  END IF;
  RETURN b;
END $$;
REVOKE ALL ON FUNCTION public.branch_for_row(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.branch_for_row(uuid, uuid, uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.set_row_branch()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE r jsonb; handler uuid;
BEGIN
  IF NEW.branch_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM crm_branches WHERE user_id = NEW.user_id) THEN RETURN NEW; END IF;
  r := to_jsonb(NEW);
  handler := (r->>'owner_member_id')::uuid;
  IF r->>'staff_id' IS NOT NULL THEN
    SELECT member_user_id INTO handler FROM appointment_staff WHERE id = (r->>'staff_id')::uuid AND user_id = NEW.user_id;
  END IF;
  NEW.branch_id := branch_for_row(NEW.user_id, (r->>'instance_id')::uuid, NEW.contact_id, handler, (r->>'created_by')::uuid);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.set_row_branch() FROM PUBLIC, anon, authenticated;

-- Quotes keep following their customer (336). One without a customer, or whose
-- customer has no branch, takes the branch of the person who made it; when the
-- customer is deleted the quote stays in its branch.
CREATE OR REPLACE FUNCTION public.quotes_set_branch()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.branch_id IS NULL OR (NEW.contact_id IS NOT NULL AND NEW.contact_id IS DISTINCT FROM OLD.contact_id) THEN
    NEW.branch_id := branch_for_row(NEW.user_id, NULL, NEW.contact_id, NULL, NEW.created_by);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.quotes_set_branch() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.branches_autotag(p_user uuid)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE n integer := 0; k integer; t text;
BEGIN
  UPDATE contacts c SET branch_id = x.branch_id
    FROM (SELECT DISTINCT ON (ca.contact_id) ca.contact_id, b.id AS branch_id
            FROM conversation_assignments ca
            JOIN crm_branches b ON b.instance_id = ca.instance_id AND b.user_id = p_user AND b.is_active
           WHERE ca.owner_id = p_user AND ca.contact_id IS NOT NULL
           ORDER BY ca.contact_id, ca.last_message_at DESC NULLS LAST) x
   WHERE c.id = x.contact_id AND c.user_id = p_user AND c.branch_id IS NULL;
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  UPDATE commerce_orders o SET branch_id = b.id
    FROM crm_branches b
   WHERE o.user_id = p_user AND o.branch_id IS NULL AND b.user_id = p_user AND b.is_active AND b.instance_id = o.instance_id;
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  UPDATE crm_orders o SET branch_id = b.id
    FROM crm_branches b
   WHERE o.user_id = p_user AND o.branch_id IS NULL AND b.user_id = p_user AND b.is_active AND b.instance_id = o.instance_id;
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  -- The rest through their customer.
  FOREACH t IN ARRAY ARRAY['crm_deals', 'appointments', 'quotes', 'commerce_orders', 'crm_orders'] LOOP
    EXECUTE format('UPDATE %I r SET branch_id = c.branch_id FROM contacts c
                     WHERE r.user_id = $1 AND r.branch_id IS NULL AND c.id = r.contact_id AND c.user_id = $1 AND c.branch_id IS NOT NULL', t) USING p_user;
    GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  END LOOP;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.branches_autotag(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.branches_autotag(uuid) TO service_role;

-- Existing rows without a branch, only in accounts that have branches.
UPDATE public.crm_deals d SET branch_id = x.branch_id
  FROM (SELECT id, public.branch_for_row(user_id, NULL, contact_id, owner_member_id, created_by) AS branch_id
          FROM public.crm_deals WHERE branch_id IS NULL AND user_id IN (SELECT user_id FROM public.crm_branches)) x
 WHERE d.id = x.id AND d.branch_id IS NULL AND x.branch_id IS NOT NULL;
UPDATE public.appointments a SET branch_id = x.branch_id
  FROM (SELECT p.id, public.branch_for_row(p.user_id, NULL, p.contact_id, s.member_user_id, p.created_by) AS branch_id
          FROM public.appointments p LEFT JOIN public.appointment_staff s ON s.id = p.staff_id AND s.user_id = p.user_id
         WHERE p.branch_id IS NULL AND p.user_id IN (SELECT user_id FROM public.crm_branches)) x
 WHERE a.id = x.id AND a.branch_id IS NULL AND x.branch_id IS NOT NULL;
UPDATE public.quotes q SET branch_id = x.branch_id
  FROM (SELECT id, public.branch_for_row(user_id, NULL, contact_id, NULL, created_by) AS branch_id
          FROM public.quotes WHERE branch_id IS NULL AND user_id IN (SELECT user_id FROM public.crm_branches)) x
 WHERE q.id = x.id AND q.branch_id IS NULL AND x.branch_id IS NOT NULL;
UPDATE public.commerce_orders o SET branch_id = x.branch_id
  FROM (SELECT id, public.branch_for_row(user_id, instance_id, contact_id, NULL, created_by) AS branch_id
          FROM public.commerce_orders WHERE branch_id IS NULL AND user_id IN (SELECT user_id FROM public.crm_branches)) x
 WHERE o.id = x.id AND o.branch_id IS NULL AND x.branch_id IS NOT NULL;
UPDATE public.crm_orders o SET branch_id = x.branch_id
  FROM (SELECT id, public.branch_for_row(user_id, instance_id, contact_id, NULL, NULL) AS branch_id
          FROM public.crm_orders WHERE branch_id IS NULL AND user_id IN (SELECT user_id FROM public.crm_branches)) x
 WHERE o.id = x.id AND o.branch_id IS NULL AND x.branch_id IS NOT NULL;

DROP TRIGGER IF EXISTS set_row_branch ON public.crm_deals;
CREATE TRIGGER set_row_branch BEFORE INSERT OR UPDATE OF contact_id, owner_member_id ON public.crm_deals
  FOR EACH ROW EXECUTE FUNCTION public.set_row_branch();
DROP TRIGGER IF EXISTS set_row_branch ON public.appointments;
CREATE TRIGGER set_row_branch BEFORE INSERT OR UPDATE OF contact_id, staff_id ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.set_row_branch();
DROP TRIGGER IF EXISTS set_row_branch ON public.commerce_orders;
CREATE TRIGGER set_row_branch BEFORE INSERT OR UPDATE OF contact_id ON public.commerce_orders
  FOR EACH ROW EXECUTE FUNCTION public.set_row_branch();
DROP TRIGGER IF EXISTS set_row_branch ON public.crm_orders;
CREATE TRIGGER set_row_branch BEFORE INSERT OR UPDATE OF contact_id ON public.crm_orders
  FOR EACH ROW EXECUTE FUNCTION public.set_row_branch();

NOTIFY pgrst, 'reload schema';
