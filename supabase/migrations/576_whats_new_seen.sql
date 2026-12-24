-- 576: The "What's new" notice of the dashboard is shown once per person.
-- Holds the id of the last release the person closed (lib/whats-new/release.ts).
-- Additive and idempotent.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS whats_new_seen text;
