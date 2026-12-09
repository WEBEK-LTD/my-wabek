-- 048: partner / integrations hardening (additive, idempotent — safe to re-run).
--
-- The app keeps working before this runs: every new column is read with a
-- fallback (lib/db-compat isMissingDbObject) and only adds protection.
--
--  1. api_keys.created_by — who created the key (owner or a team member).
--     Lets a removed member's keys be revoked (lib/api-key-auth.ts
--     revokeMemberCreatedKeys) and lets Wix setup refuse member-created keys.
--  2. wix_user_links.linked_by / api_key_id — who linked a Wix site to the
--     account and with which API key. A link dies with its key (CASCADE) and
--     is ignored by the app once that member leaves the team.
--  3. white_label_settings: the case-insensitive unique index on custom_domain
--     now covers VERIFIED domains only, so two unverified claims can coexist
--     until one of them proves ownership with the TXT record (the app then
--     releases the other unverified claims).
--  4. system_settings key 'lock:netlify_domain_aliases' is used as a short
--     lock around Netlify alias updates — no schema change (key is unique).
--
-- No data is modified.

-- ── 1. api_keys.created_by ───────────────────────────────────────────────────
ALTER TABLE public.api_keys
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS api_keys_user_created_by_idx ON public.api_keys (user_id, created_by);

-- ── 2. wix_user_links audit columns ──────────────────────────────────────────
DO $$
BEGIN
  IF to_regclass('public.wix_user_links') IS NULL THEN
    RETURN;
  END IF;
  ALTER TABLE public.wix_user_links
    ADD COLUMN IF NOT EXISTS linked_by uuid REFERENCES public.users(id) ON DELETE CASCADE;
  ALTER TABLE public.wix_user_links
    ADD COLUMN IF NOT EXISTS api_key_id uuid REFERENCES public.api_keys(id) ON DELETE CASCADE;
  CREATE INDEX IF NOT EXISTS wix_user_links_linked_by_idx ON public.wix_user_links (linked_by);
  CREATE INDEX IF NOT EXISTS wix_user_links_api_key_idx ON public.wix_user_links (api_key_id);
END $$;

-- ── 3. white_label_settings: unique custom_domain among verified rows only ───
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'white_label_settings' AND column_name = 'domain_verified') THEN
    RAISE NOTICE '048: white_label_settings.domain_verified missing (run 043 first) — unique index left as is';
    RETURN;
  END IF;
  IF EXISTS (
    SELECT lower(custom_domain) FROM public.white_label_settings
    WHERE custom_domain IS NOT NULL AND custom_domain <> '' AND domain_verified = true
    GROUP BY lower(custom_domain) HAVING count(*) > 1
  ) THEN
    RAISE NOTICE '048: duplicate verified custom_domain values — unique index left as is';
    RETURN;
  END IF;
  DROP INDEX IF EXISTS public.uq_white_label_custom_domain_ci;
  CREATE UNIQUE INDEX IF NOT EXISTS uq_white_label_verified_domain_ci
    ON public.white_label_settings (lower(custom_domain))
    WHERE custom_domain IS NOT NULL AND custom_domain <> '' AND domain_verified = true;
  CREATE INDEX IF NOT EXISTS white_label_custom_domain_ci_idx
    ON public.white_label_settings (lower(custom_domain))
    WHERE custom_domain IS NOT NULL AND custom_domain <> '';
END $$;

-- ── Inspection queries (read-only; run by hand, NOT part of the migration) ──
--
-- Stripe Connect resellers (closed for new resellers; earnings no longer
-- credited from Connect invoices) and their stored balances:
--   SELECT rp.user_id, u.email, rp.stripe_connect_account_id,
--          rp.balance_pending, rp.balance_total
--   FROM reseller_profiles rp JOIN users u ON u.id = rp.user_id
--   WHERE rp.stripe_connect_account_id IS NOT NULL;
--
-- Earnings that were credited for subscriptions billed on a Connect account
-- (the reseller already received that money directly):
--   SELECT re.*
--   FROM reseller_earnings re
--   JOIN subscriptions s ON s.user_id = re.referred_user_id
--   WHERE s.stripe_account_id IS NOT NULL;
--
-- Reseller plans that are not in USD (checkout is refused until repriced):
--   SELECT id, reseller_id, custom_name, currency, custom_price_monthly, custom_price_yearly, is_active
--   FROM reseller_plans WHERE upper(coalesce(currency, 'USD')) <> 'USD';
--
-- Sub-accounts whose limits exceed the owner's plan (now clamped at runtime):
--   SELECT sa.id, sa.owner_id, sa.max_contacts, p.max_contacts AS plan_contacts,
--          sa.max_messages_month, p.max_messages_month AS plan_messages
--   FROM sub_accounts sa JOIN users o ON o.id = sa.owner_id JOIN plans p ON p.id = o.plan_id
--   WHERE (p.max_contacts > 0 AND (sa.max_contacts < 0 OR sa.max_contacts > p.max_contacts))
--      OR (p.max_messages_month > 0 AND (sa.max_messages_month < 0 OR sa.max_messages_month > p.max_messages_month));
--
-- Coexisting unverified domain claims:
--   SELECT lower(custom_domain), count(*) FROM white_label_settings
--   WHERE custom_domain IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
