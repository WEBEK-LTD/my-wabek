-- 211: Website lead capture (#26) and the website chat widget that hands off to
-- WhatsApp (#111). Additive and idempotent: safe to re-run.
--
-- One embed per account (site_embeds) carries the public key used by the single
-- <script> snippet; it configures the floating WhatsApp button and the chat
-- widget. Forms are embedded with the same script (data-wabek-form="<public_id>").
-- All tables are server-only (RLS on, no anon/authenticated grants): public
-- traffic goes through /api/public/site/* with the service role.

-- ── Account embed: public key + floating button + chat widget settings ───────
CREATE TABLE IF NOT EXISTS public.site_embeds (
  user_id            uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  public_key         text        NOT NULL UNIQUE CHECK (public_key ~ '^[A-Za-z0-9]{16,40}$'),
  -- Hostnames the snippet may run on (empty = any). Matched on the page's host.
  allowed_domains    text[]      NOT NULL DEFAULT '{}',
  -- WhatsApp number the button / hand-off opens (digits, E.164 without +).
  instance_id        uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  wa_phone           text        CHECK (wa_phone IS NULL OR wa_phone ~ '^[0-9]{6,20}$'),
  button_enabled     boolean     NOT NULL DEFAULT false,
  -- { position, color, text_color, greeting, prefill, label, show_on[], hide_on[], delay_s, capture_utm, mobile, desktop }
  button_config      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  chat_enabled       boolean     NOT NULL DEFAULT false,
  -- { title, greeting, color, position, ask_email, kb_answers, language, offline_text }
  chat_config        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_site_embeds_instance ON public.site_embeds (instance_id) WHERE instance_id IS NOT NULL;

-- ── Lead forms ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.lead_forms (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  public_id          text        NOT NULL UNIQUE CHECK (public_id ~ '^[A-Za-z0-9]{10,40}$'),
  name               text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  -- [{ key, label, type: text|email|phone|textarea|select|number|date|checkbox, required, options[], map: name|phone|email|field:<crm key>|note }]
  fields             jsonb       NOT NULL DEFAULT '[]'::jsonb,
  -- Deal in a chosen pipeline (null pipeline = contact only).
  create_deal        boolean     NOT NULL DEFAULT true,
  pipeline_id        uuid        REFERENCES public.crm_pipelines(id) ON DELETE SET NULL,
  stage_id           uuid        REFERENCES public.crm_stages(id) ON DELETE SET NULL,
  deal_title         text        CHECK (deal_title IS NULL OR char_length(deal_title) <= 200),
  tags               text[]      NOT NULL DEFAULT '{}',
  -- Optional WhatsApp welcome (only when the visitor ticked the consent box).
  welcome_enabled    boolean     NOT NULL DEFAULT false,
  welcome_text       text        CHECK (welcome_text IS NULL OR char_length(welcome_text) <= 1000),
  instance_id        uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  consent_text       text        CHECK (consent_text IS NULL OR char_length(consent_text) <= 500),
  submit_label       text        CHECK (submit_label IS NULL OR char_length(submit_label) <= 60),
  success_message    text        CHECK (success_message IS NULL OR char_length(success_message) <= 500),
  redirect_url       text        CHECK (redirect_url IS NULL OR char_length(redirect_url) <= 1000),
  -- { color, radius, theme: light|dark|auto, language }
  style              jsonb       NOT NULL DEFAULT '{}'::jsonb,
  is_active          boolean     NOT NULL DEFAULT true,
  submissions_count  integer     NOT NULL DEFAULT 0,
  last_submission_at timestamptz,
  created_by         uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_forms_user ON public.lead_forms (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_forms_pipeline ON public.lead_forms (pipeline_id) WHERE pipeline_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lead_forms_stage ON public.lead_forms (stage_id) WHERE stage_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lead_forms_instance ON public.lead_forms (instance_id) WHERE instance_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lead_forms_created_by ON public.lead_forms (created_by) WHERE created_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.lead_form_submissions (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  form_id            uuid        NOT NULL REFERENCES public.lead_forms(id) ON DELETE CASCADE,
  contact_id         uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  deal_id            uuid        REFERENCES public.crm_deals(id) ON DELETE SET NULL,
  data               jsonb       NOT NULL DEFAULT '{}'::jsonb,
  utm                jsonb       NOT NULL DEFAULT '{}'::jsonb,
  page_url           text        CHECK (page_url IS NULL OR char_length(page_url) <= 2000),
  referrer           text        CHECK (referrer IS NULL OR char_length(referrer) <= 2000),
  ip_hash            text,
  consent            boolean     NOT NULL DEFAULT false,
  -- none | sent | failed | skipped (no consent / no number / outside plan)
  welcome_status     text        NOT NULL DEFAULT 'none' CHECK (welcome_status IN ('none', 'sent', 'failed', 'skipped')),
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_subs_form ON public.lead_form_submissions (form_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_subs_user ON public.lead_form_submissions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_subs_contact ON public.lead_form_submissions (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lead_subs_deal ON public.lead_form_submissions (deal_id) WHERE deal_id IS NOT NULL;

-- ── Floating button / widget events (clicks, opens) for the dashboard stats ──
CREATE TABLE IF NOT EXISTS public.site_embed_events (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind               text        NOT NULL CHECK (kind IN ('button_click', 'chat_open', 'chat_handoff', 'form_view')),
  page_url           text        CHECK (page_url IS NULL OR char_length(page_url) <= 2000),
  utm                jsonb       NOT NULL DEFAULT '{}'::jsonb,
  ref_id             uuid,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_site_events_user ON public.site_embed_events (user_id, kind, created_at DESC);

-- ── Website chat widget conversations (#111) ──────────────────────────────────
CREATE TABLE IF NOT EXISTS public.chat_widget_sessions (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- Random token kept by the visitor's browser (sessionStorage) to continue.
  visitor_token      text        NOT NULL UNIQUE CHECK (visitor_token ~ '^[A-Za-z0-9]{20,64}$'),
  name               text        CHECK (name IS NULL OR char_length(name) <= 200),
  phone              text        CHECK (phone IS NULL OR phone ~ '^[0-9]{6,20}$'),
  email              text        CHECK (email IS NULL OR char_length(email) <= 200),
  question           text        CHECK (question IS NULL OR char_length(question) <= 2000),
  contact_id         uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  -- [{ role: visitor|bot, text, article_id?, at }]
  transcript         jsonb       NOT NULL DEFAULT '[]'::jsonb,
  kb_article_ids     uuid[]      NOT NULL DEFAULT '{}',
  page_url           text        CHECK (page_url IS NULL OR char_length(page_url) <= 2000),
  utm                jsonb       NOT NULL DEFAULT '{}'::jsonb,
  status             text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'handed_off', 'closed')),
  -- Short code in the prefilled WhatsApp text, ties the first message to this session.
  handoff_code       text        UNIQUE CHECK (handoff_code IS NULL OR handoff_code ~ '^[A-Z0-9]{4,12}$'),
  handed_off_at      timestamptz,
  ip_hash            text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_widget_user ON public.chat_widget_sessions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_widget_contact ON public.chat_widget_sessions (contact_id) WHERE contact_id IS NOT NULL;

-- ── Lockdown: server-only tables ──────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['site_embeds', 'lead_forms', 'lead_form_submissions', 'site_embed_events', 'chat_widget_sessions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
