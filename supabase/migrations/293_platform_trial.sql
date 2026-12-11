-- 293: Platform growth — 14-day full-plan trial, then Free (roadmap #129).
-- Additive, idempotent. The feature is OFF until an admin turns it on
-- (system_settings 'platform_trial', /admin/trial).
--
-- platform_trials                 one row per account that ever got the trial
--                                 (a second trial is never granted)
-- platform_trial_reseller_prefs   a reseller's choice for the customers who sign
--                                 up through their invite: inherit | on | off
--
-- During the trial users.plan_id is the trial plan and users.plan_expires_at
-- the trial end, so every existing feature / limit check applies the trial
-- plan; the daily expire-plans cron moves the account back to Free at the end
-- (no data is deleted; records above the Free limits become read-only).

CREATE TABLE IF NOT EXISTS public.platform_trials (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  plan_id         uuid        REFERENCES public.plans(id) ON DELETE SET NULL,
  source          text        NOT NULL DEFAULT 'signup' CHECK (source IN ('signup', 'admin')),
  reseller_id     uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  status          text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'converted', 'expired', 'cancelled')),
  started_at      timestamptz NOT NULL DEFAULT now(),
  ends_at         timestamptz NOT NULL,
  reminders_sent  text[]      NOT NULL DEFAULT '{}',    -- 'day10' | 'day13' | 'ended'
  converted_at    timestamptz,
  ended_at        timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
-- One trial per account, ever.
CREATE UNIQUE INDEX IF NOT EXISTS platform_trials_user_key ON public.platform_trials (user_id);
CREATE INDEX IF NOT EXISTS platform_trials_status_idx ON public.platform_trials (status, ends_at);
CREATE INDEX IF NOT EXISTS platform_trials_plan_idx ON public.platform_trials (plan_id);
CREATE INDEX IF NOT EXISTS platform_trials_reseller_idx ON public.platform_trials (reseller_id);

CREATE TABLE IF NOT EXISTS public.platform_trial_reseller_prefs (
  reseller_id  uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  mode         text        NOT NULL DEFAULT 'inherit' CHECK (mode IN ('inherit', 'on', 'off')),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.platform_trials               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_trial_reseller_prefs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.platform_trials, public.platform_trial_reseller_prefs FROM anon, authenticated;
GRANT ALL ON TABLE public.platform_trials, public.platform_trial_reseller_prefs TO service_role;
