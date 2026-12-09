-- 046: Sign-in hardening (additive, idempotent — safe to re-run).
--
-- The app works before this runs (trusted devices are looked up and updated
-- in place by (user_id, device_fingerprint) without needing the index).
--
--  1. trusted_devices: one row per (user, device).
--     "Trust this device" used to insert a new row on every sign-in. Keep the
--     newest row of each (user_id, device_fingerprint) pair, then enforce it
--     with a unique index.
--  2. trusted_devices: drop rows that can no longer match anything.
--     Browsers are now identified by a random token in an HttpOnly cookie,
--     stored as its SHA-256 (64 hex), and the mobile app by its install id
--     (`ios-<16 hex>`, stored hashed from now on; un-hashed rows still match
--     until they expire). The old browser fingerprints (a 32-bit hash computed
--     in the page, or sha256(ip+user agent) cut to 16 hex) are never accepted
--     again; removing them keeps Settings → Devices honest.
--  3. system_settings: magic sign-in tokens (Wix "open dashboard") are now
--     stored under the SHA-256 of the token. Tokens live 5 minutes; remove any
--     leftover magic_login_* rows older than a day (including old plain-text ones).
--
-- Existing accounts are not changed: accounts created before email
-- verification was required keep their current users.is_verified value.

-- Columns the app writes (present since 004; added here for databases built from 009 only).
ALTER TABLE public.trusted_devices ADD COLUMN IF NOT EXISTS user_agent   text;
ALTER TABLE public.trusted_devices ADD COLUMN IF NOT EXISTS trusted_at   timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.trusted_devices ADD COLUMN IF NOT EXISTS last_used_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.trusted_devices ADD COLUMN IF NOT EXISTS expires_at   timestamptz NOT NULL DEFAULT (now() + interval '30 days');

-- ── 1. one row per (user, device) ────────────────────────────────────────────
DELETE FROM public.trusted_devices t
USING public.trusted_devices newer
WHERE t.user_id = newer.user_id
  AND t.device_fingerprint = newer.device_fingerprint
  AND (newer.trusted_at, newer.id) > (t.trusted_at, t.id);

CREATE UNIQUE INDEX IF NOT EXISTS trusted_devices_user_fingerprint_key
  ON public.trusted_devices (user_id, device_fingerprint);

-- ── 2. fingerprints that are no longer accepted ──────────────────────────────
DELETE FROM public.trusted_devices
WHERE device_fingerprint !~ '^[0-9a-f]{64}$'
  AND device_fingerprint !~ '^[a-z]{2,12}-[0-9a-f]{16}$';

-- Expired rows are useless too.
DELETE FROM public.trusted_devices WHERE expires_at < now();

-- ── 3. stale magic sign-in tokens ────────────────────────────────────────────
DELETE FROM public.system_settings
WHERE key LIKE 'magic\_login\_%'
  AND updated_at < now() - interval '1 day';
