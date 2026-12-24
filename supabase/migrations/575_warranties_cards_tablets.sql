-- 575: Contracts, warranties, printed labels, business cards and shop tablets.
--
-- 1. contracts.send_days / send_message: the link validity and the message chosen when a
--    contract is saved as a draft. They were lost, and the draft went out with the defaults.
-- 2. queue_tickets.instance_id: the number the ticket's messages are sent from. A tablet with
--    its own number sent them from the default number of the queue. queue_join() stores it.
-- 3. A warranty that is deleted gives its printed label back (it stayed "registered", so the
--    customer could not register again); one that comes back from the recycle bin takes it again.
-- 4. record_text(), attention_on(): computed columns to search and filter warranties and
--    maintenance plans in the database. The page did it in the browser over 1,000 rows.
-- 5. business_card_stats(), warranty_scan_stats(), warranty_batch_counts(),
--    kiosk_device_stats(), product_categories(): figures that were added up from at most
--    1,000 rows (the limit of one answer of the data API), so busy accounts saw too low numbers.
--
-- Additive and idempotent.

ALTER TABLE public.contracts ADD COLUMN IF NOT EXISTS send_days integer;
ALTER TABLE public.contracts ADD COLUMN IF NOT EXISTS send_message text;

ALTER TABLE public.queue_tickets ADD COLUMN IF NOT EXISTS instance_id uuid REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_queue_tickets_instance ON public.queue_tickets (instance_id) WHERE instance_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.queue_join(p_line uuid, p_date date, p_row jsonb, p_phones text[] DEFAULT NULL)
RETURNS SETOF public.queue_tickets LANGUAGE plpgsql SET search_path = public AS $$
DECLARE ln public.queue_lines%ROWTYPE; mine public.queue_tickets%ROWTYPE;
BEGIN
  SELECT * INTO ln FROM public.queue_lines WHERE id = p_line FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF cardinality(p_phones) > 0 THEN
    SELECT * INTO mine FROM public.queue_tickets
     WHERE line_id = p_line AND ticket_date = p_date AND customer_phone = ANY (p_phones) AND status IN ('waiting', 'called')
     ORDER BY number LIMIT 1;
    IF FOUND THEN RETURN NEXT mine; RETURN; END IF;
  END IF;
  RETURN QUERY
    INSERT INTO public.queue_tickets (id, user_id, line_id, ticket_date, number, customer_name, customer_phone, contact_id, instance_id)
    SELECT (p_row->>'id')::uuid, ln.user_id, p_line, p_date,
           (SELECT COALESCE(MAX(number), 0) + 1 FROM public.queue_tickets WHERE line_id = p_line AND ticket_date = p_date),
           p_row->>'customer_name', p_row->>'customer_phone', (p_row->>'contact_id')::uuid, (p_row->>'instance_id')::uuid
    RETURNING *;
END $$;

-- 3. Labels follow their warranty. The other labels of a voided batch are void, so its freed label is too.
CREATE OR REPLACE FUNCTION public.warranty_label_follows() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE warranty_serials s SET warranty_id = NULL, registered_at = NULL,
      status = CASE WHEN EXISTS (SELECT 1 FROM warranty_serials v WHERE v.batch_id = s.batch_id AND v.status = 'void') THEN 'void' ELSE 'unused' END
    WHERE s.warranty_id = OLD.id AND s.status = 'registered';
    RETURN OLD;
  END IF;
  -- Only a restored row is older than its insert; a new registration claims its label itself.
  IF NEW.created_at < now() - interval '1 minute' AND NEW.registration_page_id IS NOT NULL AND NEW.serial_number IS NOT NULL THEN
    UPDATE warranty_serials SET warranty_id = NEW.id, registered_at = NEW.created_at, status = 'registered'
    WHERE user_id = NEW.user_id AND page_id = NEW.registration_page_id AND serial = upper(NEW.serial_number)
      AND status <> 'registered';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS warranty_label_free ON public.warranties;
CREATE TRIGGER warranty_label_free BEFORE DELETE ON public.warranties FOR EACH ROW EXECUTE FUNCTION public.warranty_label_follows();
DROP TRIGGER IF EXISTS warranty_label_take ON public.warranties;
CREATE TRIGGER warranty_label_take AFTER INSERT ON public.warranties FOR EACH ROW EXECUTE FUNCTION public.warranty_label_follows();
-- Labels of warranties that are already gone.
UPDATE public.warranty_serials SET status = 'unused', registered_at = NULL WHERE status = 'registered' AND warranty_id IS NULL;

-- 4. Computed columns.
CREATE OR REPLACE FUNCTION public.record_text(w public.warranties) RETURNS text
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT concat_ws(' ', w.product_name, w.serial_number, c.name, c.phone) FROM (SELECT 1) one LEFT JOIN contacts c ON c.id = w.contact_id
$$;
CREATE OR REPLACE FUNCTION public.record_text(m public.maintenance_plans) RETURNS text
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT concat_ws(' ', m.title, c.name, c.phone) FROM (SELECT 1) one LEFT JOIN contacts c ON c.id = m.contact_id
$$;
-- The day from which a plan counts as due soon (then overdue); NULL while paused or ended.
-- Same rule as maintenanceState() in lib/crm-support/warranty-dates.ts.
CREATE OR REPLACE FUNCTION public.attention_on(m public.maintenance_plans) RETURNS date
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE WHEN m.is_active IS NOT FALSE AND (m.ends_on IS NULL OR m.next_due_on <= m.ends_on)
    THEN m.next_due_on - greatest(7, coalesce(m.remind_days_before, 0)) END
$$;

-- 5. Figures.
CREATE OR REPLACE FUNCTION public.business_card_stats(p_user uuid, p_cards uuid[], p_since timestamptz)
RETURNS TABLE (card_id uuid, views bigint, saves bigint, whatsapp bigint, calls bigint, emails bigint, leads bigint, leads_period bigint, conversations bigint)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT c.id, coalesce(e.views, 0), coalesce(e.saves, 0), coalesce(e.whatsapp, 0), coalesce(e.calls, 0), coalesce(e.emails, 0),
    coalesce(a.leads, 0), coalesce(a.leads_period, 0), coalesce(a.conversations, 0)
  FROM business_cards c
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE x.kind = 'view') AS views, count(*) FILTER (WHERE x.kind = 'vcard') AS saves,
      count(*) FILTER (WHERE x.kind = 'whatsapp') AS whatsapp, count(*) FILTER (WHERE x.kind = 'call') AS calls,
      count(*) FILTER (WHERE x.kind = 'email') AS emails
    FROM business_card_events x WHERE x.card_id = c.id AND x.created_at >= p_since) e ON true
  LEFT JOIN LATERAL (
    SELECT count(*) AS conversations, count(DISTINCT x.contact_id) FILTER (WHERE x.first_touch) AS leads,
      count(DISTINCT x.contact_id) FILTER (WHERE x.first_touch AND x.created_at >= p_since) AS leads_period
    FROM crm_attributions x WHERE x.link_id = c.wa_link_id AND x.user_id = p_user) a ON true
  WHERE c.user_id = p_user AND c.id = ANY (p_cards)
$$;

-- { totals: {outcome: n}, countries: {code: n}, devices: {kind: n}, trend: [{day, views, registered}] };
-- p_step: 'day' or 'week' (day = first day of the week), days in the time zone p_tz.
CREATE OR REPLACE FUNCTION public.warranty_scan_stats(p_user uuid, p_since timestamptz, p_tz text, p_step text DEFAULT 'day', p_page uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  WITH s AS MATERIALIZED (
    SELECT outcome, coalesce(country, 'unknown') AS country, coalesce(device, 'unknown') AS device,
      date_trunc(CASE WHEN p_step = 'week' THEN 'week' ELSE 'day' END, created_at AT TIME ZONE p_tz)::date AS day
    FROM warranty_scans WHERE user_id = p_user AND created_at >= p_since AND (p_page IS NULL OR page_id = p_page))
  SELECT jsonb_build_object(
    'totals', (SELECT coalesce(jsonb_object_agg(outcome, n), '{}') FROM (SELECT outcome, count(*) AS n FROM s GROUP BY 1) t),
    'countries', (SELECT coalesce(jsonb_object_agg(country, n), '{}') FROM (SELECT country, count(*) AS n FROM s WHERE outcome = 'view' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10) t),
    'devices', (SELECT coalesce(jsonb_object_agg(device, n), '{}') FROM (SELECT device, count(*) AS n FROM s WHERE outcome = 'view' GROUP BY 1) t),
    'trend', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', day, 'views', views, 'registered', registered) ORDER BY day), '[]')
      FROM (SELECT day, count(*) FILTER (WHERE outcome = 'view') AS views, count(*) FILTER (WHERE outcome = 'registered') AS registered FROM s GROUP BY 1) t))
$$;

CREATE OR REPLACE FUNCTION public.warranty_batch_counts(p_user uuid, p_batches uuid[])
RETURNS TABLE (batch_id uuid, registered bigint, scanned bigint, printable bigint)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT s.batch_id, count(*) FILTER (WHERE s.status = 'registered'), count(*) FILTER (WHERE s.scans > 0), count(*) FILTER (WHERE s.status <> 'void')
  FROM warranty_serials s WHERE s.user_id = p_user AND s.batch_id = ANY (p_batches) GROUP BY s.batch_id
$$;

-- Submissions still being applied do not count; a product counts when it was sent.
CREATE OR REPLACE FUNCTION public.kiosk_device_stats(p_user uuid, p_device uuid, p_since timestamptz)
RETURNS TABLE (checkin bigint, loyalty bigint, feedback bigint, catalog bigint, offline_synced bigint, avg_score numeric)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT count(*) FILTER (WHERE k.mode = 'checkin'), count(*) FILTER (WHERE k.mode = 'loyalty'), count(*) FILTER (WHERE k.mode = 'feedback'),
    count(*) FILTER (WHERE k.mode = 'catalog'),
    count(*) FILTER (WHERE k.created_at - k.client_created_at > interval '2 minutes'),
    round(avg(k.score) FILTER (WHERE k.mode = 'feedback'), 2)
  FROM kiosk_submissions k
  WHERE k.user_id = p_user AND k.device_id = p_device AND k.created_at >= p_since AND k.status = 'done'
    AND NOT coalesce((k.result->>'pending')::boolean, false)
    AND (k.mode <> 'catalog' OR k.result->>'message_sent' = 'true')
$$;

CREATE OR REPLACE FUNCTION public.product_categories(p_user uuid)
RETURNS TABLE (category text, products bigint)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT p.category, count(*) FROM commerce_products p
  WHERE p.user_id = p_user AND p.is_active AND btrim(coalesce(p.category, '')) <> '' GROUP BY 1 ORDER BY 1 LIMIT 1000
$$;

REVOKE ALL ON FUNCTION public.queue_join(uuid, date, jsonb, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_join(uuid, date, jsonb, text[]) TO service_role;
REVOKE ALL ON FUNCTION public.warranty_label_follows() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_text(public.warranties) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_text(public.warranties) TO service_role;
REVOKE ALL ON FUNCTION public.record_text(public.maintenance_plans) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_text(public.maintenance_plans) TO service_role;
REVOKE ALL ON FUNCTION public.attention_on(public.maintenance_plans) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.attention_on(public.maintenance_plans) TO service_role;
REVOKE ALL ON FUNCTION public.business_card_stats(uuid, uuid[], timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_card_stats(uuid, uuid[], timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.warranty_scan_stats(uuid, timestamptz, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.warranty_scan_stats(uuid, timestamptz, text, text, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.warranty_batch_counts(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.warranty_batch_counts(uuid, uuid[]) TO service_role;
REVOKE ALL ON FUNCTION public.kiosk_device_stats(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kiosk_device_stats(uuid, uuid, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.product_categories(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.product_categories(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
