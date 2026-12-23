-- 396: Approved templates for the automatic messages of official numbers.
--
-- More than 24 hours after a customer's last message an official (Cloud API)
-- number can only send a template approved by WhatsApp. One row = the template
-- an account chose for one kind of automatic message (lib/wa-message-kinds.ts).
-- No row = that message is only sent within the 24 hours, as before.
--
-- Additive and idempotent. Server-only (RLS on, service role only).

CREATE TABLE IF NOT EXISTS public.wa_message_templates (
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind          text        NOT NULL,
  template_name text        NOT NULL,
  language      text        NOT NULL,
  variables     text[],
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind)
);

COMMENT ON COLUMN public.wa_message_templates.variables IS
  'Body variables of the template in the order they are filled (1, 2 ... or their names). WhatsApp refuses a message with more or fewer values. NULL: the name was typed by hand, all values of the kind are sent.';

ALTER TABLE public.wa_message_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.wa_message_templates FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.wa_message_templates TO service_role;

NOTIFY pgrst, 'reload schema';
