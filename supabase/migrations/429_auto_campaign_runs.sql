-- 429: Auto campaigns reach every customer they are meant for, once.
--
-- auto_winback_targets(): win-back read contacts.last_seen, which nothing
--   updates, and only the first rows of the list. Now the last inbound message
--   (or the last loyalty order) counts, and whoever was contacted since is left
--   out, so that each run goes on with the next customers. A message that
--   failed with an error in p_retry (the number, the template or the account,
--   not the customer) may be sent again.
-- auto_date_contacts(): contacts whose date variable matches one of the LIKE
--   patterns (birthday, renewal); in_window: they wrote to that number in the
--   last 24 hours.
-- auto_campaigns.run_state: NULL = the last run is finished, 'running' = a batch
--   is being sent, 'more' = the next batch follows, anything else = the reason
--   why nobody could get a message. lock_until: no other run before this time.

ALTER TABLE public.auto_campaigns ADD COLUMN IF NOT EXISTS run_state text;
ALTER TABLE public.auto_campaigns ADD COLUMN IF NOT EXISTS lock_until timestamptz;

CREATE OR REPLACE FUNCTION public.auto_winback_targets(
  p_owner uuid, p_campaign uuid, p_basis text, p_before timestamptz, p_retry text[], p_limit integer)
RETURNS TABLE (id uuid, phone text, name text, variables jsonb, last_at timestamptz)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  WITH idle AS (
    SELECT c.id, regexp_replace(c.phone, '\D', '', 'g') AS phone, c.name, c.variables, m.last_at
      FROM (SELECT contact_id, max(created_at) AS last_at
              FROM messages
             WHERE p_basis = 'message' AND user_id = p_owner AND direction = 'inbound' AND contact_id IS NOT NULL
             GROUP BY contact_id
            HAVING max(created_at) < p_before AND bool_or(channel = 'whatsapp')) m
      JOIN contacts c ON c.id = m.contact_id
     WHERE c.user_id = p_owner AND NOT c.opted_out AND NOT c.is_blocked AND c.phone !~ '[[:alpha:]@]'
    UNION ALL
    SELECT c.id, regexp_replace(a.phone, '\D', '', 'g'), COALESCE(a.name, c.name), c.variables, a.last_order_at
      FROM loyalty_accounts a
      LEFT JOIN LATERAL (
        SELECT x.id, x.name, x.variables, bool_or(x.opted_out OR x.is_blocked) OVER () AS refused
          FROM contacts x
         WHERE x.user_id = p_owner AND (x.id = a.contact_id OR x.phone IN (a.phone, '+' || a.phone))
         ORDER BY (x.id = a.contact_id) DESC NULLS LAST
         LIMIT 1) c ON true
     WHERE p_basis = 'order' AND a.user_id = p_owner AND a.orders_count > 0 AND a.last_order_at < p_before
       AND c.refused IS NOT TRUE
  )
  SELECT i.id, i.phone, i.name, i.variables, i.last_at
    FROM idle i
   WHERE length(i.phone) BETWEEN 7 AND 15
     AND NOT EXISTS (
       SELECT 1 FROM auto_campaign_sends s
        WHERE s.campaign_id = p_campaign AND s.phone = i.phone AND s.created_at >= i.last_at
          AND NOT (s.status = 'failed' AND COALESCE(s.error, '') = ANY (p_retry)))
   ORDER BY i.last_at DESC, i.phone
   LIMIT p_limit
$$;

CREATE OR REPLACE FUNCTION public.auto_date_contacts(p_owner uuid, p_field text, p_patterns text[], p_instance uuid)
RETURNS TABLE (id uuid, phone text, name text, variables jsonb, in_window boolean)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT c.id, regexp_replace(c.phone, '\D', '', 'g'), c.name, c.variables,
         EXISTS (SELECT 1 FROM messages m
                  WHERE m.user_id = p_owner AND m.contact_id = c.id AND m.direction = 'inbound'
                    AND m.instance_id = p_instance AND m.created_at > now() - interval '24 hours')
    FROM contacts c
   WHERE c.user_id = p_owner AND NOT c.opted_out AND NOT c.is_blocked
     AND c.variables ->> p_field LIKE ANY (p_patterns)
     AND c.phone !~ '[[:alpha:]@]' AND length(regexp_replace(c.phone, '\D', '', 'g')) BETWEEN 7 AND 15
$$;

REVOKE ALL ON FUNCTION public.auto_winback_targets(uuid, uuid, text, timestamptz, text[], integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.auto_date_contacts(uuid, text, text[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_winback_targets(uuid, uuid, text, timestamptz, text[], integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.auto_date_contacts(uuid, text, text[], uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
