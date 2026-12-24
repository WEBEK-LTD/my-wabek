-- 413: what is known about the connection of a WhatsApp number. Additive and idempotent.
--
-- QR numbers: since when a linked number is offline, and when the owner was told
-- (one notice per outage).
-- Cloud API numbers: what Meta answered at the last check. A number can have a
-- valid token and still be unable to send (not registered) or to receive (WABEK
-- not subscribed to its WhatsApp Business Account).

ALTER TABLE public.whatsapp_instances
  ADD COLUMN IF NOT EXISTS offline_since      timestamptz,
  ADD COLUMN IF NOT EXISTS lost_notified_at   timestamptz,
  ADD COLUMN IF NOT EXISTS meta_status        text,         -- Meta's status of the number: CONNECTED, PENDING, DISCONNECTED …
  ADD COLUMN IF NOT EXISTS meta_checked_at    timestamptz,
  ADD COLUMN IF NOT EXISTS registration_error jsonb,        -- { code, message }: why Meta refused to register it
  ADD COLUMN IF NOT EXISTS register_pin       text,         -- the two-step PIN WABEK set, encrypted (lib/secret-box.ts)
  ADD COLUMN IF NOT EXISTS webhook_error      jsonb;        -- { code, message }: why incoming messages cannot arrive

NOTIFY pgrst, 'reload schema';
