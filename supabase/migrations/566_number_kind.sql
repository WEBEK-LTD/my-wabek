-- whatsapp_instances has two columns for the kind of number: `instance_type` (what every
-- sender trusts) and the older `type`, which nothing sets when an official number is
-- connected, so it kept its default 'wa_web'. Whoever read `type` took every official
-- number for a WhatsApp Web one: the phone app (no templates, "WhatsApp Web" label),
-- the analytics page, automation rules, and the product list endpoint, which found none.
-- The code reads instance_type now; this keeps `type` equal to it for the app versions
-- that are already installed.
-- Additive and idempotent.

CREATE OR REPLACE FUNCTION public.whatsapp_instance_kind() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.instance_type IN ('wa_web', 'cloud_api') THEN
    NEW.type := NEW.instance_type;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_whatsapp_instance_kind ON public.whatsapp_instances;
CREATE TRIGGER trg_whatsapp_instance_kind
  BEFORE INSERT OR UPDATE OF instance_type, type ON public.whatsapp_instances
  FOR EACH ROW EXECUTE FUNCTION public.whatsapp_instance_kind();

UPDATE public.whatsapp_instances SET type = instance_type
 WHERE instance_type IN ('wa_web', 'cloud_api') AND type IS DISTINCT FROM instance_type;

REVOKE ALL ON FUNCTION public.whatsapp_instance_kind() FROM PUBLIC, anon, authenticated;
NOTIFY pgrst, 'reload schema';
