-- 302: Digital business cards for sales reps (roadmap #119). Additive.
--
-- business_cards        one public card per team member (or the owner):
--                       /card/<slug>, vCard, QR. "Chat on WhatsApp" goes
--                       through a tracked link (crm_wa_links, channel
--                       'salesperson') so the first message is attributed
--                       to the rep (crm_attributions.link_id).
-- business_card_events  views, vCard saves, WhatsApp / call / email taps.

CREATE TABLE IF NOT EXISTS public.business_cards (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  member_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,  -- the rep (owner or team member)
  slug          text NOT NULL CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])$'),
  full_name     text NOT NULL CHECK (char_length(full_name) BETWEEN 1 AND 120),
  job_title     text CHECK (job_title IS NULL OR char_length(job_title) <= 120),
  company       text CHECK (company IS NULL OR char_length(company) <= 120),
  branch_id     uuid,          -- branches (crm/insights-b2b) when that lands; no FK on purpose
  branch_label  text CHECK (branch_label IS NULL OR char_length(branch_label) <= 120),
  photo_url     text,
  phone         text,          -- digits, E.164 without +
  whatsapp      text,          -- digits; shown as a direct number when set
  email         text,
  website       text,
  address       text,
  bio           text CHECK (bio IS NULL OR char_length(bio) <= 600),
  socials       jsonb NOT NULL DEFAULT '{}'::jsonb,   -- { linkedin, instagram, x, facebook, tiktok, youtube }
  theme_color   text NOT NULL DEFAULT '#12B5BE' CHECK (theme_color ~ '^#[0-9A-Fa-f]{6}$'),
  wa_link_id    uuid REFERENCES public.crm_wa_links(id) ON DELETE SET NULL,
  is_active     boolean NOT NULL DEFAULT true,
  views         integer NOT NULL DEFAULT 0,
  saves         integer NOT NULL DEFAULT 0,
  wa_clicks     integer NOT NULL DEFAULT 0,
  created_by    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS business_cards_slug_key ON public.business_cards (lower(slug));
CREATE UNIQUE INDEX IF NOT EXISTS business_cards_member_key ON public.business_cards (user_id, member_id);
CREATE INDEX IF NOT EXISTS idx_business_cards_member ON public.business_cards (member_id);
CREATE INDEX IF NOT EXISTS idx_business_cards_link ON public.business_cards (wa_link_id);
CREATE INDEX IF NOT EXISTS idx_business_cards_created_by ON public.business_cards (created_by);

CREATE TABLE IF NOT EXISTS public.business_card_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  card_id     uuid NOT NULL REFERENCES public.business_cards(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('view', 'vcard', 'whatsapp', 'call', 'email', 'share')),
  country     text,
  device      text,
  referer_host text,
  ip_hash     text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bce_card ON public.business_card_events (card_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bce_user ON public.business_card_events (user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.business_card_bump(p_card uuid, p_kind text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.business_cards SET
    views = views + (CASE WHEN p_kind = 'view' THEN 1 ELSE 0 END),
    saves = saves + (CASE WHEN p_kind = 'vcard' THEN 1 ELSE 0 END),
    wa_clicks = wa_clicks + (CASE WHEN p_kind = 'whatsapp' THEN 1 ELSE 0 END)
  WHERE id = p_card;
$$;
REVOKE ALL ON FUNCTION public.business_card_bump(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_card_bump(uuid, text) TO service_role;

ALTER TABLE public.business_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_card_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.business_cards, public.business_card_events FROM anon, authenticated;
GRANT ALL ON TABLE public.business_cards, public.business_card_events TO service_role;
