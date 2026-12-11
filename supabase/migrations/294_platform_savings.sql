-- 294: Platform growth — "WABEK saved you" dashboard widget (roadmap #128).
-- Additive, idempotent. Numbers are computed live from the account's own data
-- (lib/platform-growth/savings); this table only keeps the account's inputs.

CREATE TABLE IF NOT EXISTS public.savings_widget_settings (
  user_id              uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  avg_handle_minutes   numeric(6,2) NOT NULL DEFAULT 3 CHECK (avg_handle_minutes > 0 AND avg_handle_minutes <= 120),
  hidden_metrics       text[]      NOT NULL DEFAULT '{}',
  updated_at           timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.savings_widget_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.savings_widget_settings FROM anon, authenticated;
GRANT ALL ON TABLE public.savings_widget_settings TO service_role;
