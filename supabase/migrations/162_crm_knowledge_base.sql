-- 162: Knowledge base — articles / FAQs used by the chatbot, the AI
-- auto-reply, inbox suggestions and the optional public help page
-- (roadmap #73). Settings live on helpdesk_settings (160). Idempotent.

CREATE TABLE IF NOT EXISTS public.kb_categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_kb_categories_user ON public.kb_categories (user_id, sort_order);

CREATE TABLE IF NOT EXISTS public.kb_articles (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  category_id  uuid REFERENCES public.kb_categories(id) ON DELETE SET NULL,
  title        text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  slug         text NOT NULL,
  body         text NOT NULL DEFAULT '',   -- Markdown (rendered sanitised)
  language     text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'fr', 'tr')),
  tags         text[] NOT NULL DEFAULT '{}',
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  is_public    boolean NOT NULL DEFAULT true,  -- shown on the public help page when published
  use_for_ai   boolean NOT NULL DEFAULT true,  -- chatbot / AI may answer from it
  views        integer NOT NULL DEFAULT 0,
  ai_uses      integer NOT NULL DEFAULT 0,
  created_by   uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_kb_articles_user_status ON public.kb_articles (user_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_kb_articles_category ON public.kb_articles (category_id);
CREATE INDEX IF NOT EXISTS idx_kb_articles_created_by ON public.kb_articles (created_by);

-- Counters bumped without a read-modify-write race.
CREATE OR REPLACE FUNCTION public.kb_article_bump(p_ids uuid[], p_field text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_field = 'views' THEN
    UPDATE public.kb_articles SET views = views + 1 WHERE id = ANY (p_ids);
  ELSIF p_field = 'ai_uses' THEN
    UPDATE public.kb_articles SET ai_uses = ai_uses + 1 WHERE id = ANY (p_ids);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.kb_article_bump(uuid[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kb_article_bump(uuid[], text) TO service_role;

ALTER TABLE public.kb_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kb_articles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.kb_categories, public.kb_articles FROM anon, authenticated;
GRANT ALL ON TABLE public.kb_categories, public.kb_articles TO service_role;
