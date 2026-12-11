-- 371: whatsapp_instances.is_default
-- The numbers page ("Set as default"), growth settings, referral pages, journeys,
-- automations and the Wix webhook read or write is_default, but no migration
-- created the column, so those queries failed (empty number lists, default
-- number ignored). One default per account at most.
ALTER TABLE public.whatsapp_instances ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_instances_default
  ON public.whatsapp_instances (user_id) WHERE is_default;
