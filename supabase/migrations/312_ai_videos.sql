-- 312: Personalised AI videos with the customer's name (roadmap #123). Additive, idempotent.
--
-- ai_video_templates  — overlay (the account's own recorded/uploaded base video +
--                       a text overlay of the name/offer, rendered by the
--                       separate voice-service with ffmpeg) or avatar (HeyGen /
--                       D-ID / Synthesia through the account's own API key).
-- ai_video_campaigns  — generate one video per contact of an audience, then send
--                       each on WhatsApp when it is ready.
-- ai_videos           — one generated video: async job state, stored file,
--                       landing-page token, view counters, WhatsApp message.
-- ai_video_events     — landing page opens / plays / CTA clicks (for charts).
--
-- Files live in the PRIVATE bucket ai-videos (<owner>/<area>/<id>.mp4) and are
-- served through short-lived signed URLs.

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('ai-videos', 'ai-videos', false, 104857600)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.ai_video_templates (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name               text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  kind               text        NOT NULL CHECK (kind IN ('overlay','avatar')),
  provider           text        NOT NULL CHECK (provider IN ('render','heygen','did','synthesia')),
  -- overlay
  base_video_path    text,
  base_video_bytes   bigint,
  base_video_seconds numeric(8,2),
  overlay            jsonb       NOT NULL DEFAULT '{}'::jsonb, -- {headline, subline, position, color, box, size, start, end}
  -- avatar
  avatar_id          text,                         -- HeyGen avatar id / D-ID presenter image URL / Synthesia avatar
  voice_id           text,
  script             text        CHECK (script IS NULL OR char_length(script) <= 1500),
  aspect             text        NOT NULL DEFAULT '9:16' CHECK (aspect IN ('9:16','16:9','1:1')),
  background         text,
  -- shared
  language           text        NOT NULL DEFAULT 'en',
  default_offer      text        CHECK (default_offer IS NULL OR char_length(default_offer) <= 120),
  caption            text        CHECK (caption IS NULL OR char_length(caption) <= 900),
  cta_label          text,
  cta_url            text,
  is_archived        boolean     NOT NULL DEFAULT false,
  created_by         uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'overlay' OR provider = 'render'),
  CHECK (kind <> 'avatar' OR provider <> 'render')
);
CREATE INDEX IF NOT EXISTS idx_ai_video_templates_user       ON public.ai_video_templates (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_video_templates_created_by ON public.ai_video_templates (created_by) WHERE created_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.ai_video_campaigns (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  template_id        uuid        REFERENCES public.ai_video_templates(id) ON DELETE SET NULL,
  name               text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  instance_id        uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  audience           jsonb       NOT NULL DEFAULT '{}'::jsonb, -- {contact_ids:[…]} | {tags:[…]} | {segment_id}
  offer              text        CHECK (offer IS NULL OR char_length(offer) <= 120),
  delivery           text        NOT NULL DEFAULT 'video' CHECK (delivery IN ('video','link')),
  send_when_ready    boolean     NOT NULL DEFAULT true,
  -- Approved Meta template for Cloud API numbers outside the 24 h window:
  -- VIDEO header, body {{1}} customer name, {{2}} landing link.
  wa_template_name   text,
  wa_template_lang   text        DEFAULT 'en',
  status             text        NOT NULL DEFAULT 'generating' CHECK (status IN ('generating','paused','completed','cancelled')),
  total              integer     NOT NULL DEFAULT 0,
  skipped_quota      integer     NOT NULL DEFAULT 0,
  cost_estimate      numeric(12,4) NOT NULL DEFAULT 0,
  created_by         uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  completed_at       timestamptz
);
CREATE INDEX IF NOT EXISTS idx_ai_video_campaigns_user       ON public.ai_video_campaigns (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_video_campaigns_template   ON public.ai_video_campaigns (template_id) WHERE template_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_video_campaigns_instance   ON public.ai_video_campaigns (instance_id) WHERE instance_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_video_campaigns_created_by ON public.ai_video_campaigns (created_by) WHERE created_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.ai_videos (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  campaign_id        uuid        REFERENCES public.ai_video_campaigns(id) ON DELETE CASCADE,
  template_id        uuid        REFERENCES public.ai_video_templates(id) ON DELETE SET NULL,
  contact_id         uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  phone              text,
  customer_name      text,
  vars               jsonb       NOT NULL DEFAULT '{}'::jsonb, -- {name, offer}
  provider           text        NOT NULL CHECK (provider IN ('render','heygen','did','synthesia')),
  ai_generated       boolean     NOT NULL DEFAULT false,      -- avatar videos: "AI-generated" label everywhere
  status             text        NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','rendering','ready','sending','sent','failed','cancelled')),
  send_requested     boolean     NOT NULL DEFAULT false,
  provider_job_id    text,
  attempts           integer     NOT NULL DEFAULT 0,
  next_poll_at       timestamptz,
  error              text,
  storage_path       text,
  size_bytes         bigint,
  view_token         text        NOT NULL UNIQUE,
  views              integer     NOT NULL DEFAULT 0,
  plays              integer     NOT NULL DEFAULT 0,
  cta_clicks         integer     NOT NULL DEFAULT 0,
  first_viewed_at    timestamptz,
  last_viewed_at     timestamptz,
  message_id         text,
  sent_at            timestamptz,
  usage_month        date,                         -- the vv_usage month the video was counted in
  created_by         uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_videos_user        ON public.ai_videos (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_videos_campaign    ON public.ai_videos (campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_ai_videos_template    ON public.ai_videos (template_id) WHERE template_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_videos_contact     ON public.ai_videos (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_videos_created_by  ON public.ai_videos (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_videos_jobs        ON public.ai_videos (status, next_poll_at) WHERE status IN ('queued','rendering','ready','sending');

CREATE TABLE IF NOT EXISTS public.ai_video_events (
  id         bigserial   PRIMARY KEY,
  video_id   uuid        NOT NULL REFERENCES public.ai_videos(id) ON DELETE CASCADE,
  user_id    uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind       text        NOT NULL CHECK (kind IN ('open','play','cta')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_video_events_video ON public.ai_video_events (video_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_video_events_user  ON public.ai_video_events (user_id, created_at DESC);

-- Atomic counters for the public landing page.
CREATE OR REPLACE FUNCTION public.ai_video_track(p_token text, p_kind text)
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE v record;
BEGIN
  IF p_kind NOT IN ('open','play','cta') THEN RETURN; END IF;
  UPDATE public.ai_videos SET
    views      = views + CASE WHEN p_kind = 'open' THEN 1 ELSE 0 END,
    plays      = plays + CASE WHEN p_kind = 'play' THEN 1 ELSE 0 END,
    cta_clicks = cta_clicks + CASE WHEN p_kind = 'cta' THEN 1 ELSE 0 END,
    first_viewed_at = COALESCE(first_viewed_at, CASE WHEN p_kind = 'open' THEN now() END),
    last_viewed_at  = CASE WHEN p_kind = 'open' THEN now() ELSE last_viewed_at END
  WHERE view_token = p_token
  RETURNING id, user_id INTO v;
  IF v.id IS NOT NULL THEN
    INSERT INTO public.ai_video_events (video_id, user_id, kind) VALUES (v.id, v.user_id, p_kind);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.ai_video_track(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_video_track(text, text) TO service_role;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_video_templates','ai_video_campaigns','ai_videos','ai_video_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
DO $$ BEGIN
  EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.ai_video_events_id_seq TO service_role';
END $$;
