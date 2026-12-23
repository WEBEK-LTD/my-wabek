-- 433: Journeys — paid orders, deals and tags reach journeys from where they happen.
-- Additive and idempotent: safe to re-run. Needs 432.
--
-- "Order paid" only read commerce_orders, "Tag added" only the oldest 1,000
-- tagged contacts, and a contact waiting for one of them could be sent down the
-- "Timed out" path before the event was noticed. Like crm_automation_events
-- (190), triggers now see the change whoever made it (dashboard, public API,
-- bots, imports, store integrations, COD) and never fail the write itself.
--
-- A record inserted with an old created_at is not news: the recycle bin put it
-- back, or it was brought over from another system.

-- The journeys a contact is in now.
CREATE OR REPLACE FUNCTION public.journey_running(p_user uuid, p_contact uuid, p_phone text DEFAULT NULL)
RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT ARRAY(SELECT e.id FROM journey_enrolments e
                WHERE e.user_id = p_user AND e.status IN ('active', 'waiting')
                  AND (e.contact_id = p_contact OR e.phone = NULLIF(regexp_replace(p_phone, '\D', '', 'g'), '')))
$$;

-- Keeps an event on these enrolments, for the ones that wait for it or may have it as
-- their goal, and lets the runner look at them next. A paused journey still knows it
-- when it goes on.
CREATE OR REPLACE FUNCTION public.journey_note_event(p_user uuid, p_ids uuid[], p_key text, p_note jsonb DEFAULT '{}'::jsonb)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE journey_enrolments e
     SET events = e.events || jsonb_build_object(p_key, jsonb_build_object('at', floor(extract(epoch FROM now()) * 1000)) || p_note),
         goal_checked_at = NULL
   WHERE e.id = ANY (p_ids) AND e.user_id = p_user AND e.status IN ('active', 'waiting')
     AND (e.wait_event = p_key OR p_key IN ('order_paid', 'deal_won') OR p_key LIKE 'tag:%')
$$;

-- One paid order, from any of the three order tables. The same store order can sit in
-- more than one of them: p_ref names it by store and store order id, and it counts once.
-- p_start false: it starts no journey, but whoever waits for a payment learns of it.
CREATE OR REPLACE FUNCTION public.journey_order_paid(p_user uuid, p_contact uuid, p_phone text, p_ref text, p_order uuid, p_number text, p_total numeric, p_currency text, p_start boolean DEFAULT true)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ref text := left('order:' || p_ref, 300);
BEGIN
  -- Not for the journey this very order has started.
  PERFORM journey_note_event(p_user, ARRAY(
    SELECT e.id FROM journey_enrolments e
     WHERE e.id = ANY (journey_running(p_user, p_contact, p_phone)) AND e.events->'order_paid'->>'ref' IS DISTINCT FROM v_ref
       AND NOT EXISTS (SELECT 1 FROM journey_entries q WHERE q.journey_id = e.journey_id AND q.ref = v_ref)
  ), 'order_paid', jsonb_build_object('ref', v_ref));
  INSERT INTO journey_entries (user_id, journey_id, contact_id, phone, ref, vars)
  SELECT p_user, j.id, p_contact, NULLIF(regexp_replace(p_phone, '\D', '', 'g'), ''), v_ref,
         jsonb_build_object('order_id', p_order, 'order_number', p_number, 'order_total', p_total, 'currency', p_currency)
    FROM journeys j
   WHERE p_start AND j.user_id = p_user AND j.status = 'active' AND j.trigger_type = 'trigger.order_paid'
     AND COALESCE(p_total, 0) >= CASE WHEN j.trigger_config->>'min_total' ~ '^\d+(\.\d+)?$' THEN (j.trigger_config->>'min_total')::numeric ELSE 0 END
  ON CONFLICT (journey_id, ref) DO NOTHING;
END $$;

-- commerce_orders and crm_orders (COD). commerce_orders.quiet (migration 464): the store
-- asked for no messages about the order.
CREATE OR REPLACE FUNCTION public.journey_order_event()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  o jsonb := to_jsonb(NEW);
BEGIN
  BEGIN
    IF TG_OP = 'INSERT' AND NEW.created_at < now() - interval '48 hours' THEN RETURN NEW; END IF;
    PERFORM journey_order_paid(NEW.user_id, NEW.contact_id, COALESCE(o->>'customer_phone', o->>'phone'),
      COALESCE(COALESCE(o->>'external_source', o->>'source') || ':' || NULLIF(NEW.external_id, ''), TG_TABLE_NAME || ':' || NEW.id),
      NEW.id, COALESCE(o->>'number', o->>'order_number'), NEW.total, NEW.currency, COALESCE(o->>'quiet', '') <> 'true');
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'journey_order_event: %', SQLERRM;
  END;
  RETURN NEW;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['commerce_orders', 'crm_orders'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_journey_order_insert ON public.%I', t);
    EXECUTE format('CREATE TRIGGER trg_journey_order_insert AFTER INSERT ON public.%I FOR EACH ROW
      WHEN (NEW.payment_status = ''paid'') EXECUTE FUNCTION public.journey_order_event()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_journey_order_update ON public.%I', t);
    EXECUTE format('CREATE TRIGGER trg_journey_order_update AFTER UPDATE OF payment_status ON public.%I FOR EACH ROW
      WHEN (NEW.payment_status = ''paid'' AND OLD.payment_status IS DISTINCT FROM ''paid'') EXECUTE FUNCTION public.journey_order_event()', t);
  END LOOP;
END $$;

-- Orders of connected stores. Only what happens after the store was connected is news:
-- the import brings in old orders. Trendyol does not allow messages to buyers and
-- Foodics orders are till receipts (lib/integrations/engine.ts): both start nothing.
CREATE OR REPLACE FUNCTION public.journey_store_order_event()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  store   integration_connections%ROWTYPE;
  ordered text := NEW.data->>'createdAt';
BEGIN
  BEGIN
    SELECT * INTO store FROM integration_connections c WHERE c.id = NEW.connection_id;
    IF store.provider IN ('trendyol', 'foodics') THEN RETURN NEW; END IF;
    IF TG_OP = 'INSERT' AND NOT (CASE WHEN ordered ~ '^\d{4}-\d\d-\d\d'
         THEN ordered::timestamptz > GREATEST(store.created_at, now() - interval '48 hours')
         ELSE store.sync_cursor->>'import_done_at' IS NOT NULL END) THEN RETURN NEW; END IF;
    PERFORM journey_order_paid(NEW.user_id, NEW.contact_id, NEW.phone, store.provider || ':' || NEW.external_id, NEW.id, NEW.data->>'number',
      CASE WHEN jsonb_typeof(NEW.data->'total'->'amount') = 'number' THEN (NEW.data->'total'->>'amount')::numeric END, NEW.data->'total'->>'currency');
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'journey_store_order_event: %', SQLERRM;
  END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_journey_store_order_insert ON public.integration_records;
CREATE TRIGGER trg_journey_store_order_insert AFTER INSERT ON public.integration_records FOR EACH ROW
  WHEN (NEW.kind = 'order' AND NEW.data->>'paid' = 'true') EXECUTE FUNCTION public.journey_store_order_event();
DROP TRIGGER IF EXISTS trg_journey_store_order_update ON public.integration_records;
CREATE TRIGGER trg_journey_store_order_update AFTER UPDATE OF data ON public.integration_records FOR EACH ROW
  WHEN (NEW.kind = 'order' AND NEW.data->>'paid' = 'true' AND OLD.data->>'paid' IS DISTINCT FROM 'true') EXECUTE FUNCTION public.journey_store_order_event();

-- Deals: stage entered, won.
CREATE OR REPLACE FUNCTION public.journey_deal_event()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    IF TG_OP = 'INSERT' AND NEW.created_at < now() - interval '10 minutes' THEN RETURN NEW; END IF;
    IF TG_OP = 'INSERT' OR NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
      INSERT INTO journey_entries (user_id, journey_id, contact_id, ref, vars)
      SELECT NEW.user_id, j.id, NEW.contact_id, 'deal:' || NEW.id || ':' || floor(extract(epoch FROM clock_timestamp()) * 1000),
             jsonb_build_object('deal_id', NEW.id, 'deal_title', NEW.title, 'deal_value', NEW.value, 'currency', NEW.currency)
        FROM journeys j
       WHERE j.user_id = NEW.user_id AND j.status = 'active' AND j.trigger_type = 'trigger.deal_stage' AND j.trigger_config->>'stage_id' = NEW.stage_id::text
      ON CONFLICT (journey_id, ref) DO NOTHING;
    END IF;
    IF NEW.status = 'won' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'won') THEN
      PERFORM journey_note_event(NEW.user_id, journey_running(NEW.user_id, NEW.contact_id), 'deal_won');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'journey_deal_event: %', SQLERRM;
  END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_journey_deal_insert ON public.crm_deals;
CREATE TRIGGER trg_journey_deal_insert AFTER INSERT ON public.crm_deals FOR EACH ROW
  WHEN (NEW.contact_id IS NOT NULL) EXECUTE FUNCTION public.journey_deal_event();
DROP TRIGGER IF EXISTS trg_journey_deal_update ON public.crm_deals;
CREATE TRIGGER trg_journey_deal_update AFTER UPDATE OF stage_id, status ON public.crm_deals FOR EACH ROW
  WHEN (NEW.contact_id IS NOT NULL) EXECUTE FUNCTION public.journey_deal_event();

-- Contacts: tags added.
CREATE OR REPLACE FUNCTION public.journey_tag_event()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  added text;
BEGIN
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM journeys j WHERE j.user_id = NEW.user_id AND j.status IN ('active', 'paused')) THEN RETURN NEW; END IF;
    FOR added IN
      SELECT lower(btrim(t)) FROM unnest(NEW.tags) AS t WHERE btrim(t) <> ''
      EXCEPT SELECT lower(btrim(t)) FROM unnest(CASE WHEN TG_OP = 'UPDATE' THEN OLD.tags END) AS t
    LOOP
      PERFORM journey_note_event(NEW.user_id, journey_running(NEW.user_id, NEW.id), 'tag:' || added);
      INSERT INTO journey_entries (user_id, journey_id, contact_id, ref)
      SELECT NEW.user_id, j.id, NEW.id, 'tag:' || NEW.id || ':' || floor(extract(epoch FROM clock_timestamp()) * 1000) FROM journeys j
       WHERE j.user_id = NEW.user_id AND j.status = 'active' AND j.trigger_type = 'trigger.tag_added' AND lower(btrim(j.trigger_config->>'tag')) = added
      ON CONFLICT (journey_id, ref) DO NOTHING;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'journey_tag_event: %', SQLERRM;
  END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_journey_tag_insert ON public.contacts;
CREATE TRIGGER trg_journey_tag_insert AFTER INSERT ON public.contacts FOR EACH ROW
  WHEN (cardinality(NEW.tags) > 0 AND NEW.created_at > now() - interval '10 minutes') EXECUTE FUNCTION public.journey_tag_event();
DROP TRIGGER IF EXISTS trg_journey_tag_update ON public.contacts;
CREATE TRIGGER trg_journey_tag_update AFTER UPDATE OF tags ON public.contacts FOR EACH ROW
  WHEN (NEW.tags IS DISTINCT FROM OLD.tags) EXECUTE FUNCTION public.journey_tag_event();

-- A contact that was put back or brought over has not entered a segment just now.
-- Deferred: the recycle bin puts the contact's own journey_seen rows back after it.
CREATE OR REPLACE FUNCTION public.journey_contact_put_back()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    INSERT INTO journey_seen (journey_id, user_id, contact_id, key)
    SELECT j.id, j.user_id, NEW.id, COALESCE(j.trigger_state->>'key', '') FROM journeys j
     WHERE j.user_id = NEW.user_id AND j.status IN ('active', 'paused') AND j.trigger_type = 'trigger.segment_entered'
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'journey_contact_put_back: %', SQLERRM;
  END;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_journey_contact_put_back ON public.contacts;
CREATE CONSTRAINT TRIGGER trg_journey_contact_put_back AFTER INSERT ON public.contacts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.created_at < now() - interval '10 minutes') EXECUTE FUNCTION public.journey_contact_put_back();

-- ── Server (service role) only ───────────────────────────────────────────────
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'journey_running(uuid, uuid, text)', 'journey_note_event(uuid, uuid[], text, jsonb)', 'journey_order_paid(uuid, uuid, text, text, uuid, text, numeric, text, boolean)',
    'journey_order_event()', 'journey_store_order_event()', 'journey_deal_event()', 'journey_tag_event()', 'journey_contact_put_back()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
