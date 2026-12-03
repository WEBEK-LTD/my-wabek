-- 040: Index for the contacts list order (additive, idempotent — safe to re-run).
--
-- The dashboard contacts list, its export, the tag facets and the bulk
-- actions read a tenant's contacts ordered by (created_at DESC, id DESC) and
-- page through large sets with a keyset cursor on that pair
-- (lib/contacts-query.ts). This index serves both the ORDER BY and the
-- keyset condition without sorting all of a tenant's rows on every page.
--
-- On a large contacts table, run it by hand with CONCURRENTLY (outside a
-- transaction) to avoid blocking writes while it builds:
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_contacts_user_created_id
--     ON public.contacts (user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_contacts_user_created_id
  ON public.contacts (user_id, created_at DESC, id DESC);
