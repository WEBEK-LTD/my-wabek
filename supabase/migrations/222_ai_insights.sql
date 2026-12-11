-- 222: CRM AI — conversation insights (roadmap #85 #86 #87 #88 #89). Additive and idempotent.
--
--   * ai_summaries               — conversation summary + suggested next step (on demand / after close)
--   * ai_conversation_insights   — latest sentiment and buying intent per contact (inbox badges,
--                                  filters, lead score rule `ai_buying_intent`, priority routing)
--   * ai_field_suggestions       — values found in the chat (email, city, budget …) for a person to
--                                  accept, or applied automatically above the confidence threshold
--   * ai_message_annotations     — voice-note transcripts and translations; originals are kept
--   * ai_translation_prefs       — live translation on/off per conversation (contact)

CREATE TABLE IF NOT EXISTS public.ai_summaries (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id     uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  instance_id    uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  summary        text        NOT NULL,
  next_step      text,
  key_points     jsonb       NOT NULL DEFAULT '[]'::jsonb,
  trigger        text        NOT NULL DEFAULT 'manual' CHECK (trigger IN ('manual', 'auto', 'api')),
  message_count  integer     NOT NULL DEFAULT 0,
  last_message_at timestamptz,
  language       text,
  model          text,
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_summaries_contact ON public.ai_summaries (contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_summaries_user ON public.ai_summaries (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_summaries_instance ON public.ai_summaries (instance_id);

CREATE TABLE IF NOT EXISTS public.ai_conversation_insights (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id         uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  sentiment          text        CHECK (sentiment IN ('positive', 'neutral', 'negative', 'angry')),
  sentiment_score    numeric(4,3),                                   -- -1 … 1
  intent             text        CHECK (intent IN ('none', 'low', 'medium', 'high')),
  intent_score       integer     CHECK (intent_score BETWEEN 0 AND 100),
  reasons            jsonb       NOT NULL DEFAULT '[]'::jsonb,
  language           text,
  messages_analyzed  integer     NOT NULL DEFAULT 0,
  last_message_at    timestamptz,
  analyzed_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, contact_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_insights_contact ON public.ai_conversation_insights (contact_id);
CREATE INDEX IF NOT EXISTS idx_ai_insights_filters ON public.ai_conversation_insights (user_id, sentiment, intent);

CREATE TABLE IF NOT EXISTS public.ai_field_suggestions (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id         uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  field_key          text        NOT NULL CHECK (field_key ~ '^[A-Za-z0-9_.-]{1,64}$'),
  field_label        text,
  value              text        NOT NULL CHECK (char_length(value) <= 500),
  previous_value     text,
  confidence         numeric(3,2) NOT NULL DEFAULT 0,
  evidence           text,
  status             text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'auto_applied', 'superseded')),
  source             text        NOT NULL DEFAULT 'analysis' CHECK (source IN ('analysis', 'agent')),
  decided_by         uuid,
  decided_at         timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_suggestions_contact ON public.ai_field_suggestions (contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_suggestions_user ON public.ai_field_suggestions (user_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_suggestions_pending ON public.ai_field_suggestions (contact_id, field_key) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS public.ai_message_annotations (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  message_id         uuid        NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  contact_id         uuid        REFERENCES public.contacts(id) ON DELETE CASCADE,
  transcript         text,
  transcript_lang    text,
  audio_seconds      numeric(8,2),
  transcript_status  text        CHECK (transcript_status IN ('done', 'failed', 'too_large', 'quota')),
  translation        text,
  translation_lang   text,
  original_text      text,                                           -- agent reply before translation
  original_lang      text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_annotations_user ON public.ai_message_annotations (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_annotations_contact ON public.ai_message_annotations (contact_id);
CREATE INDEX IF NOT EXISTS idx_ai_annotations_transcript_fts ON public.ai_message_annotations
  USING gin (to_tsvector('simple', coalesce(transcript, ''))) WHERE transcript IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.ai_translation_prefs (
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id     uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  enabled        boolean     NOT NULL DEFAULT false,
  customer_lang  text,
  updated_by     uuid,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, contact_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_translation_prefs_contact ON public.ai_translation_prefs (contact_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_summaries', 'ai_conversation_insights', 'ai_field_suggestions', 'ai_message_annotations', 'ai_translation_prefs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
