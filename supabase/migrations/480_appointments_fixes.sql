-- 480: appointments, events and queue: reminders that are tried again, freed
-- payments, record access through the linked staff member, places of an event
-- counted under a lock. Additive and safe to run again.

-- ── Appointments ──────────────────────────────────────────────────────────────
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS moved_at           timestamptz,  -- last new time: reminders count from here
  ADD COLUMN IF NOT EXISTS reminder_retry_at  timestamptz,  -- a reminder could not be sent: next try
  ADD COLUMN IF NOT EXISTS reminder_error     text,         -- why the last reminder did not arrive
  ADD COLUMN IF NOT EXISTS reminder_asked_at  timestamptz,  -- a reminder asked for a confirmation
  ADD COLUMN IF NOT EXISTS staff_member_id    uuid;         -- account person behind staff_id (appointment_staff.member_user_id)

-- Event ids that could not be deleted from the staff member's Google Calendar.
ALTER TABLE public.appointment_staff
  ADD COLUMN IF NOT EXISTS google_pending_deletes text[] NOT NULL DEFAULT ARRAY[]::text[];

CREATE OR REPLACE FUNCTION public.appointment_staff_member()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT s.member_user_id INTO NEW.staff_member_id FROM public.appointment_staff s WHERE s.id = NEW.staff_id;
  IF NOT FOUND THEN NEW.staff_member_id := NULL; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_appointment_staff_member ON public.appointments;
CREATE TRIGGER trg_appointment_staff_member BEFORE INSERT OR UPDATE OF staff_id ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.appointment_staff_member();

CREATE OR REPLACE FUNCTION public.appointment_staff_relink()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.appointments SET staff_member_id = NEW.member_user_id
   WHERE staff_id = NEW.id AND staff_member_id IS DISTINCT FROM NEW.member_user_id;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_appointment_staff_relink ON public.appointment_staff;
CREATE TRIGGER trg_appointment_staff_relink AFTER UPDATE OF member_user_id ON public.appointment_staff
  FOR EACH ROW WHEN (OLD.member_user_id IS DISTINCT FROM NEW.member_user_id) EXECUTE FUNCTION public.appointment_staff_relink();

UPDATE public.appointments a SET staff_member_id = s.member_user_id
  FROM public.appointment_staff s
 WHERE s.id = a.staff_id AND a.staff_member_id IS DISTINCT FROM s.member_user_id;

CREATE INDEX IF NOT EXISTS idx_appointments_staff_member ON public.appointments (staff_member_id) WHERE staff_member_id IS NOT NULL;
-- Waiting people whose offer could not be delivered yet.
CREATE INDEX IF NOT EXISTS idx_appt_waitlist_offer_retry ON public.appointment_waitlist (offer_expires_at) WHERE status = 'waiting' AND offer_expires_at IS NOT NULL;

-- ── Events ────────────────────────────────────────────────────────────────────
ALTER TABLE public.event_registrations
  ADD COLUMN IF NOT EXISTS cancel_reason text;  -- 'unpaid' = released by the payment deadline

-- One registration, counted under a lock on the event so the last place cannot
-- be given away twice. No row back = the event is full. p_over: staff may add
-- people beyond the capacity.
CREATE OR REPLACE FUNCTION public.event_register(p_event uuid, p_row jsonb, p_over boolean DEFAULT false)
RETURNS SETOF public.event_registrations LANGUAGE plpgsql SET search_path = public AS $$
DECLARE ev public.crm_events%ROWTYPE; taken integer;
BEGIN
  SELECT * INTO ev FROM public.crm_events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF ev.capacity IS NOT NULL AND NOT p_over THEN
    SELECT count(*) INTO taken FROM public.event_registrations WHERE event_id = p_event AND status <> 'cancelled';
    IF taken >= ev.capacity THEN RETURN; END IF;
  END IF;
  RETURN QUERY
    INSERT INTO public.event_registrations (user_id, event_id, contact_id, name, phone, email, ticket_code, status, hold_expires_at)
    VALUES (ev.user_id, p_event, (p_row->>'contact_id')::uuid, p_row->>'name', p_row->>'phone', p_row->>'email', p_row->>'ticket_code',
            COALESCE(p_row->>'status', 'registered'), (p_row->>'hold_expires_at')::timestamptz)
    RETURNING *;
END $$;

-- Registrations per event and status, without the 1000-row limit of a list.
CREATE OR REPLACE FUNCTION public.event_registration_counts(p_events uuid[])
RETURNS TABLE (event_id uuid, status text, n bigint) LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT r.event_id, r.status, count(*) FROM public.event_registrations r WHERE r.event_id = ANY (p_events) GROUP BY 1, 2
$$;

-- ── Queue ─────────────────────────────────────────────────────────────────────
ALTER TABLE public.queue_tickets
  ADD COLUMN IF NOT EXISTS message_sent_at timestamptz;  -- the number reached the customer on WhatsApp

-- One number per person and day, counted and stored under a lock on the line, so
-- people who scan in the same moment all get a number of their own. A number the
-- phone already holds comes back unchanged (p_row->>'id' is not its id then).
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
    INSERT INTO public.queue_tickets (id, user_id, line_id, ticket_date, number, customer_name, customer_phone, contact_id)
    SELECT (p_row->>'id')::uuid, ln.user_id, p_line, p_date,
           (SELECT COALESCE(MAX(number), 0) + 1 FROM public.queue_tickets WHERE line_id = p_line AND ticket_date = p_date),
           p_row->>'customer_name', p_row->>'customer_phone', (p_row->>'contact_id')::uuid
    RETURNING *;
END $$;

CREATE INDEX IF NOT EXISTS idx_queue_tickets_open ON public.queue_tickets (ticket_date) WHERE status IN ('waiting', 'called');

-- ── Server only ───────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.appointment_staff_member() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.appointment_staff_relink() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.event_register(uuid, jsonb, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.event_registration_counts(uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_join(uuid, date, jsonb, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_join(uuid, date, jsonb, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.event_register(uuid, jsonb, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.event_registration_counts(uuid[]) TO service_role;

NOTIFY pgrst, 'reload schema';
