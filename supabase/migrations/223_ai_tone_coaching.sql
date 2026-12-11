-- 223: CRM AI — "sounds like the owner" tone profile (#93) and agent reply
-- quality scoring (#94). Additive and idempotent.
--
--   * ai_tone_profiles  — opt-in style profile learnt from the account's own past
--                         outbound messages (human-written only)
--   * ai_tone_examples  — redacted example replies (phone numbers, emails, links,
--                         card / IBAN / codes removed) chosen by similarity as few-shot examples
--   * ai_reply_scores   — score of a human reply (speed, tone, accuracy vs the knowledge
--                         base, missed upsell) with a coaching tip. Internal only: never
--                         sent to customers.

CREATE TABLE IF NOT EXISTS public.ai_tone_profiles (
  user_id        uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  status         text        NOT NULL DEFAULT 'none' CHECK (status IN ('none', 'building', 'ready', 'error')),
  summary        text,
  traits         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  example_count  integer     NOT NULL DEFAULT 0,
  source_count   integer     NOT NULL DEFAULT 0,
  error          text,
  built_at       timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ai_tone_examples (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  text        text        NOT NULL CHECK (char_length(text) <= 600),
  context     text        CHECK (char_length(context) <= 400),      -- the customer message it answered (redacted)
  language    text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_tone_examples_user ON public.ai_tone_examples (user_id);

CREATE TABLE IF NOT EXISTS public.ai_reply_scores (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  agent_id          uuid        NOT NULL,                             -- person who sent the reply (owner or member)
  message_id        uuid        NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  contact_id        uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  inbound_excerpt   text,
  reply_excerpt     text,
  response_seconds  integer,
  speed_score       integer     CHECK (speed_score BETWEEN 0 AND 100),
  tone_score        integer     CHECK (tone_score BETWEEN 0 AND 100),
  accuracy_score    integer     CHECK (accuracy_score BETWEEN 0 AND 100),
  upsell_missed     boolean     NOT NULL DEFAULT false,
  overall           integer     CHECK (overall BETWEEN 0 AND 100),
  coaching          text,
  flags             jsonb       NOT NULL DEFAULT '[]'::jsonb,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_reply_scores_agent ON public.ai_reply_scores (user_id, agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_reply_scores_user ON public.ai_reply_scores (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_reply_scores_contact ON public.ai_reply_scores (contact_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_tone_profiles', 'ai_tone_examples', 'ai_reply_scores'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
