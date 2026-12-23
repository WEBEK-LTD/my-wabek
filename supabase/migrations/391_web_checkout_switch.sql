-- 391: Website checkout switch + platform support WhatsApp number.
--
-- web_checkout_enabled (Admin → Settings → Billing): when false (the default),
-- WABEK's own Stripe Checkout is closed — /api/billing refuses 'checkout' with
-- 403 web_checkout_disabled and the billing page shows "How to upgrade"
-- (support / Wix / the mobile apps). Legacy Stripe portal / cancel, Stripe
-- webhooks, gift codes, Apple / Google notifications and resellers billing
-- with their OWN Stripe keys are not affected.
--
-- support_whatsapp_number: the platform's support WhatsApp (digits, optional +).
-- Empty = the WhatsApp button is hidden.
--
-- Values are JSON-encoded like the other system_settings rows read by
-- lib/settings.ts getSetting(). Idempotent: existing values are kept.

INSERT INTO public.system_settings (key, value)
SELECT 'web_checkout_enabled', 'false'
WHERE NOT EXISTS (SELECT 1 FROM public.system_settings WHERE key = 'web_checkout_enabled');

INSERT INTO public.system_settings (key, value)
SELECT 'support_whatsapp_number', '""'
WHERE NOT EXISTS (SELECT 1 FROM public.system_settings WHERE key = 'support_whatsapp_number');
