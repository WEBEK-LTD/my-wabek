-- One-time codes: what became of them, and the template that works.
--
-- 1. otp_codes.wa_message_id / instance_id / delivery_status / delivery_error / delivery_at:
--    WhatsApp reports later that a code could not be delivered. The report found no message
--    (codes are never stored in the chat) and was dropped. The code itself is not kept.
--    otp_codes.source: the API or the customer portal asked for the code.
-- 2. whatsapp_instances.otp_template: name, language and form of the authentication template
--    that worked last on this number. Every code used to try up to 24 forms one after another.
--
-- Additive and idempotent.

ALTER TABLE public.otp_codes ADD COLUMN IF NOT EXISTS wa_message_id   text;
ALTER TABLE public.otp_codes ADD COLUMN IF NOT EXISTS instance_id     uuid;
ALTER TABLE public.otp_codes ADD COLUMN IF NOT EXISTS source          text;
ALTER TABLE public.otp_codes ADD COLUMN IF NOT EXISTS delivery_status text;
ALTER TABLE public.otp_codes ADD COLUMN IF NOT EXISTS delivery_error  jsonb;
ALTER TABLE public.otp_codes ADD COLUMN IF NOT EXISTS delivery_at     timestamptz;

CREATE INDEX IF NOT EXISTS otp_codes_wa_message_idx ON public.otp_codes (wa_message_id) WHERE wa_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS otp_codes_instance_idx ON public.otp_codes (instance_id, created_at) WHERE instance_id IS NOT NULL;

ALTER TABLE public.whatsapp_instances ADD COLUMN IF NOT EXISTS otp_template jsonb;

NOTIFY pgrst, 'reload schema';
