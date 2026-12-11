-- 311: AI voice bot that answers phone calls (roadmap #122). Additive, idempotent.
--
-- voice_numbers  — a phone number the account connected from its own telephony
--                  provider (Twilio Programmable Voice; Vonage Voice API), with
--                  the bot's greeting, AI disclosure, language/voice, business
--                  hours, handoff rules and what the bot may do (KB answers,
--                  bookings, orders, leads).
-- voice_calls    — one row per call: transcript, summary, recording, outcome,
--                  links to the appointment / order / deal / callback task it
--                  created, follow-up WhatsApp status and post-call processing.
-- Recordings are copied into the private crm-files bucket (migration 164)
-- under <owner>/voice/<call id>.mp3 and served through signed URLs.

CREATE TABLE IF NOT EXISTS public.voice_numbers (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  provider              text        NOT NULL CHECK (provider IN ('twilio','vonage')),
  phone_number          text        NOT NULL CHECK (phone_number ~ '^\+[1-9][0-9]{6,14}$'),
  label                 text,
  provider_number_id    text,                    -- Twilio IncomingPhoneNumber SID (PN…) / Vonage msisdn
  webhook_token         text        NOT NULL UNIQUE,
  mode                  text        NOT NULL DEFAULT 'gather' CHECK (mode IN ('gather','stream')),
  is_active             boolean     NOT NULL DEFAULT false,
  webhook_configured_at timestamptz,
  language              text        NOT NULL DEFAULT 'en-US',
  voice                 text,                    -- provider voice name (null = default for the language)
  tts_provider          text        NOT NULL DEFAULT 'provider' CHECK (tts_provider IN ('provider','elevenlabs')),
  elevenlabs_voice_id   text,
  business_name         text,
  greeting              text        CHECK (greeting IS NULL OR char_length(greeting) <= 500),
  disclosure_text       text        CHECK (disclosure_text IS NULL OR char_length(disclosure_text) <= 400), -- null = default per language
  instructions          text        CHECK (instructions IS NULL OR char_length(instructions) <= 4000),
  timezone              text        NOT NULL DEFAULT 'UTC',
  business_hours        jsonb       NOT NULL DEFAULT '{}'::jsonb, -- {"mon":[{"start":"09:00","end":"17:00"}]}; {} = always open
  after_hours_action    text        NOT NULL DEFAULT 'ai' CHECK (after_hours_action IN ('ai','voicemail','forward')),
  forward_number        text        CHECK (forward_number IS NULL OR forward_number ~ '^\+[1-9][0-9]{6,14}$'),
  handoff_keywords      text[]      NOT NULL DEFAULT ARRAY['agent','human','representative','موظف','انسان','إنسان','خدمة العملاء','conseiller','humain','temsilci','insan']::text[],
  handoff_on_request    boolean     NOT NULL DEFAULT true,
  max_call_minutes      integer     NOT NULL DEFAULT 10 CHECK (max_call_minutes BETWEEN 1 AND 60),
  record_calls          boolean     NOT NULL DEFAULT false,
  can_answer_kb         boolean     NOT NULL DEFAULT true,
  can_book              boolean     NOT NULL DEFAULT false,
  can_take_orders       boolean     NOT NULL DEFAULT false,
  can_capture_leads     boolean     NOT NULL DEFAULT true,
  booking_service_id    uuid        REFERENCES public.appointment_services(id) ON DELETE SET NULL,
  followup_enabled      boolean     NOT NULL DEFAULT true,
  followup_instance_id  uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  -- Approved Meta template for the follow-up outside the 24 h window (Cloud API):
  -- body {{1}} customer name, {{2}} what was agreed on the call.
  followup_template_name text,
  followup_template_lang text       DEFAULT 'en',
  callback_assignee_id  uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_by            uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, phone_number)
);
CREATE INDEX IF NOT EXISTS idx_voice_numbers_user          ON public.voice_numbers (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_voice_numbers_service       ON public.voice_numbers (booking_service_id) WHERE booking_service_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_voice_numbers_instance      ON public.voice_numbers (followup_instance_id) WHERE followup_instance_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_voice_numbers_assignee      ON public.voice_numbers (callback_assignee_id) WHERE callback_assignee_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_voice_numbers_created_by    ON public.voice_numbers (created_by) WHERE created_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.voice_calls (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  number_id          uuid        REFERENCES public.voice_numbers(id) ON DELETE SET NULL,
  provider           text        NOT NULL CHECK (provider IN ('twilio','vonage')),
  provider_call_id   text        NOT NULL,       -- Twilio CallSid / Vonage call uuid
  direction          text        NOT NULL DEFAULT 'inbound' CHECK (direction IN ('inbound','outbound')),
  from_number        text,
  to_number          text,
  contact_id         uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  status             text        NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','completed','failed')),
  outcome            text        CHECK (outcome IS NULL OR outcome IN ('answered','booked','order','lead','forwarded','callback','voicemail','cap_reached','disabled','abandoned')),
  language           text,
  mode               text        NOT NULL DEFAULT 'gather' CHECK (mode IN ('gather','stream')),
  started_at         timestamptz NOT NULL DEFAULT now(),
  ended_at           timestamptz,
  duration_seconds   integer     CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  billable_minutes   integer     NOT NULL DEFAULT 0,
  turns              integer     NOT NULL DEFAULT 0,
  empty_turns        integer     NOT NULL DEFAULT 0,
  transcript         jsonb       NOT NULL DEFAULT '[]'::jsonb, -- [{role:'bot'|'caller'|'system', text, at}]
  state              jsonb       NOT NULL DEFAULT '{}'::jsonb, -- bot memory (name given, tools used…)
  summary            text,
  agreed             text,                       -- what was agreed (sent in the follow-up)
  handoff_reason     text,
  forwarded_to       text,
  callback_task_id   uuid        REFERENCES public.crm_tasks(id) ON DELETE SET NULL,
  appointment_id     uuid        REFERENCES public.appointments(id) ON DELETE SET NULL,
  order_id           uuid,                       -- commerce_orders.id (no FK: commerce may be on another schema version)
  deal_id            uuid        REFERENCES public.crm_deals(id) ON DELETE SET NULL,
  note_id            uuid        REFERENCES public.crm_notes(id) ON DELETE SET NULL,
  recording_sid      text,
  recording_url      text,                       -- provider URL (needs the account's credentials)
  recording_path     text,                       -- crm-files object once copied
  recording_seconds  integer,
  voicemail          boolean     NOT NULL DEFAULT false,
  followup_status    text        NOT NULL DEFAULT 'pending' CHECK (followup_status IN ('pending','sent','skipped','failed')),
  followup_error     text,
  followup_message_id text,
  cost_estimate      numeric(12,4) NOT NULL DEFAULT 0,
  processed_at       timestamptz,
  process_attempts   integer     NOT NULL DEFAULT 0,
  error              text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_call_id)
);
CREATE INDEX IF NOT EXISTS idx_voice_calls_user        ON public.voice_calls (user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_voice_calls_number      ON public.voice_calls (number_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_voice_calls_contact     ON public.voice_calls (contact_id, started_at DESC) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_voice_calls_task        ON public.voice_calls (callback_task_id) WHERE callback_task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_voice_calls_appointment ON public.voice_calls (appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_voice_calls_deal        ON public.voice_calls (deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_voice_calls_note        ON public.voice_calls (note_id) WHERE note_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_voice_calls_unprocessed ON public.voice_calls (ended_at) WHERE processed_at IS NULL AND status <> 'in_progress';
CREATE INDEX IF NOT EXISTS idx_voice_calls_live        ON public.voice_calls (started_at) WHERE status = 'in_progress';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['voice_numbers','voice_calls'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
