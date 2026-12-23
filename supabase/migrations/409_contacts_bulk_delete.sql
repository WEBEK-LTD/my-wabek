-- 409: deleting many customers at once keeps them in the recycle bin.
--
-- Deleting one customer stored a copy in the recycle bin (240); deleting many
-- stored nothing, so they could not be brought back. This function copies and
-- deletes one part of the list in the same transaction: no customer is deleted
-- without its copy. p_keep_until NULL = the plan has no recycle bin.
-- Returns how many customers were deleted. Idempotent.
CREATE OR REPLACE FUNCTION public.contacts_bulk_delete(p_user uuid, p_ids uuid[], p_by uuid, p_keep_until timestamptz)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE n integer;
BEGIN
  IF p_keep_until IS NOT NULL THEN
    -- Same columns as governDelete() in lib/governance/audit.ts.
    INSERT INTO recycle_bin (user_id, entity_type, entity_id, label, data, deleted_by, expires_at)
    SELECT c.user_id, 'contact', c.id, nullif(left(concat_ws(' · ', nullif(c.name, ''), nullif(c.phone, '')), 200), ''), to_jsonb(c), p_by, p_keep_until
      FROM contacts c
     WHERE c.user_id = p_user AND c.id = ANY (p_ids)
       FOR UPDATE;
  END IF;
  DELETE FROM contacts WHERE user_id = p_user AND id = ANY (p_ids);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.contacts_bulk_delete(uuid, uuid[], uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.contacts_bulk_delete(uuid, uuid[], uuid, timestamptz) TO service_role;

-- Deleting a customer also deletes their conversations; without this index
-- every deleted customer reads the whole table.
CREATE INDEX IF NOT EXISTS idx_conversation_assignments_contact ON public.conversation_assignments (contact_id);

NOTIFY pgrst, 'reload schema';
