-- 577: Customers with a WhatsApp username. Meta may leave the phone number out
-- of their messages and sends its own id instead ("TR.1234…", one per customer
-- and business). It is kept next to the number, so that a customer who takes a
-- username later stays the same contact (lib/wa-inbound/contact.ts).
-- Additive and idempotent.
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS wa_user_id text;
CREATE INDEX IF NOT EXISTS contacts_wa_user_id_idx ON public.contacts (user_id, wa_user_id) WHERE wa_user_id IS NOT NULL;
NOTIFY pgrst, 'reload schema';
