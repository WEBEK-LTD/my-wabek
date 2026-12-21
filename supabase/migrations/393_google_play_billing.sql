-- 393: Google Play Billing (Android in-app subscriptions).
--
-- google_play_purchases: one row per Play purchase token. The user's
-- subscriptions row holds stripe_subscription_id 'google:<40 hex of
-- SHA-256(root token)>' (lib/store-iap/google-state.ts); a chain of tokens
-- (upgrade / downgrade / re-subscribe, linked by linkedPurchaseToken) shares
-- the root id. A token replaced by a newer one is marked superseded_by so its
-- own expiry never ends the new plan. The raw token is kept server-side only
-- (it is needed to re-read the purchase from the Play API).
--
-- google_play_notifications: Real-time developer notifications already handled
-- (Pub/Sub messageId), so a redelivered message is not processed twice.
--
-- Additive and idempotent. Server-only (RLS on, service_role only).

CREATE TABLE IF NOT EXISTS public.google_play_purchases (
  token_hash          text        PRIMARY KEY,               -- SHA-256 hex of purchase_token
  purchase_token      text        NOT NULL,
  root_id             text        NOT NULL,                  -- 'google:…' = subscriptions.stripe_subscription_id
  user_id             uuid        REFERENCES public.users(id) ON DELETE CASCADE,
  product_id          text,
  base_plan_id        text,
  linked_token_hash   text,
  superseded_by       text,
  state               text,
  expires_at          timestamptz,
  auto_renew          boolean,
  acknowledged        boolean     NOT NULL DEFAULT false,
  test_purchase       boolean     NOT NULL DEFAULT false,
  latest_order_id     text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_google_play_purchases_user ON public.google_play_purchases (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_google_play_purchases_root ON public.google_play_purchases (root_id);

CREATE TABLE IF NOT EXISTS public.google_play_notifications (
  message_id          text        PRIMARY KEY,
  kind                text        NOT NULL,
  notification_type   integer,
  token_hash          text,
  outcome             text,
  received_at         timestamptz NOT NULL DEFAULT now(),
  processed_at        timestamptz
);
CREATE INDEX IF NOT EXISTS idx_google_play_notifications_received ON public.google_play_notifications (received_at DESC);

ALTER TABLE public.google_play_purchases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.google_play_purchases FROM anon, authenticated;
GRANT ALL ON TABLE public.google_play_purchases TO service_role;

ALTER TABLE public.google_play_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.google_play_notifications FROM anon, authenticated;
GRANT ALL ON TABLE public.google_play_notifications TO service_role;
