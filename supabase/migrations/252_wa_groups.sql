-- 252: WhatsApp groups and Channels (newsletters) on WhatsApp Web (QR) numbers (#109).
-- Additive and idempotent. Group traffic lives in its own tables: it never
-- enters messages / conversation_assignments, and no bot runs on it.
--
--   wa_groups             groups of a QR number (synced from the Baileys server)
--   wa_group_messages     group inbox (inbound from members, outbound from agents)
--   wa_group_sends        one message to several groups, paced by the runner
--   wa_group_exports      consent log of "export members to contacts"
--   wa_newsletters        WhatsApp Channels the number administers
--   wa_newsletter_posts   posts sent to a Channel
-- Plan flags: allow_wa_groups / allow_wa_newsletters (migration 259).

CREATE TABLE IF NOT EXISTS public.wa_groups (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instance_id          uuid        NOT NULL REFERENCES public.whatsapp_instances(id) ON DELETE CASCADE,
  jid                  text        NOT NULL CHECK (jid ~ '^[0-9-]{5,40}@g\.us$'),
  subject              text,
  description          text,
  size                 integer     NOT NULL DEFAULT 0,
  is_admin             boolean     NOT NULL DEFAULT false,
  announce             boolean     NOT NULL DEFAULT false,   -- only admins may send
  is_community         boolean     NOT NULL DEFAULT false,
  inbox_enabled        boolean     NOT NULL DEFAULT true,
  unread               integer     NOT NULL DEFAULT 0,
  last_message_at      timestamptz,
  last_message_preview text,
  synced_at            timestamptz,
  left_at              timestamptz,                         -- no longer in the number's groups
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (instance_id, jid)
);
CREATE INDEX IF NOT EXISTS idx_wa_groups_user ON public.wa_groups(user_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_groups_instance ON public.wa_groups(instance_id);

CREATE TABLE IF NOT EXISTS public.wa_group_messages (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  group_id         uuid        NOT NULL REFERENCES public.wa_groups(id) ON DELETE CASCADE,
  instance_id      uuid        NOT NULL REFERENCES public.whatsapp_instances(id) ON DELETE CASCADE,
  wa_message_id    text,
  direction        text        NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  sender_jid       text,
  sender_phone     text,
  sender_name      text,
  type             text        NOT NULL DEFAULT 'text',
  content          text        NOT NULL DEFAULT '',
  media_url        text,
  media_mime_type  text,
  media_filename   text,
  status           text        NOT NULL DEFAULT 'sent' CHECK (status IN ('pending', 'sent', 'delivered', 'read', 'failed')),
  sent_by          uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  send_id          uuid,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_wa_group_messages_group ON public.wa_group_messages(group_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_group_messages_user ON public.wa_group_messages(user_id);
CREATE INDEX IF NOT EXISTS idx_wa_group_messages_instance_out ON public.wa_group_messages(instance_id, created_at) WHERE direction = 'outbound';
CREATE INDEX IF NOT EXISTS idx_wa_group_messages_sent_by ON public.wa_group_messages(sent_by) WHERE sent_by IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_group_messages_wa_id ON public.wa_group_messages(group_id, wa_message_id) WHERE wa_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.wa_group_sends (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instance_id      uuid        NOT NULL REFERENCES public.whatsapp_instances(id) ON DELETE CASCADE,
  created_by       uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  text             text        NOT NULL DEFAULT '',
  media_url        text,
  media_type       text,
  media_mime_type  text,
  media_filename   text,
  group_ids        uuid[]      NOT NULL DEFAULT '{}',
  results          jsonb       NOT NULL DEFAULT '[]',     -- [{group_id, ok, error?, at}]
  status           text        NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'done', 'failed', 'cancelled')),
  total            integer     NOT NULL DEFAULT 0,
  sent_count       integer     NOT NULL DEFAULT 0,
  failed_count     integer     NOT NULL DEFAULT 0,
  next_index       integer     NOT NULL DEFAULT 0,
  next_at          timestamptz NOT NULL DEFAULT now(),
  error            text,
  finished_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_wa_group_sends_user ON public.wa_group_sends(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_group_sends_instance ON public.wa_group_sends(instance_id);
CREATE INDEX IF NOT EXISTS idx_wa_group_sends_created_by ON public.wa_group_sends(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_group_sends_due ON public.wa_group_sends(next_at) WHERE status IN ('queued', 'sending');

CREATE TABLE IF NOT EXISTS public.wa_group_exports (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  group_id         uuid        REFERENCES public.wa_groups(id) ON DELETE SET NULL,
  group_subject    text,
  exported_by      uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  consent_note     text,
  consent_at       timestamptz NOT NULL DEFAULT now(),
  tag              text,
  created_count    integer     NOT NULL DEFAULT 0,
  tagged_count     integer     NOT NULL DEFAULT 0,
  skipped_count    integer     NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_wa_group_exports_user ON public.wa_group_exports(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_group_exports_group ON public.wa_group_exports(group_id);
CREATE INDEX IF NOT EXISTS idx_wa_group_exports_by ON public.wa_group_exports(exported_by) WHERE exported_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.wa_newsletters (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instance_id      uuid        NOT NULL REFERENCES public.whatsapp_instances(id) ON DELETE CASCADE,
  jid              text        NOT NULL CHECK (jid ~ '^[0-9]{5,40}@newsletter$'),
  name             text,
  description      text,
  invite           text,
  subscribers      integer,
  role             text,                                     -- viewer_metadata.role (OWNER / ADMIN / SUBSCRIBER …)
  last_posted_at   timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (instance_id, jid)
);
CREATE INDEX IF NOT EXISTS idx_wa_newsletters_user ON public.wa_newsletters(user_id);
CREATE INDEX IF NOT EXISTS idx_wa_newsletters_instance ON public.wa_newsletters(instance_id);

CREATE TABLE IF NOT EXISTS public.wa_newsletter_posts (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  newsletter_id    uuid        NOT NULL REFERENCES public.wa_newsletters(id) ON DELETE CASCADE,
  text             text        NOT NULL DEFAULT '',
  media_url        text,
  media_mime_type  text,
  status           text        NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'failed')),
  wa_message_id    text,
  error            text,
  created_by       uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_wa_newsletter_posts_nl ON public.wa_newsletter_posts(newsletter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_newsletter_posts_user ON public.wa_newsletter_posts(user_id);
CREATE INDEX IF NOT EXISTS idx_wa_newsletter_posts_by ON public.wa_newsletter_posts(created_by) WHERE created_by IS NOT NULL;

-- ── Lockdown: server-only tables (service role through the API) ─────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_groups', 'wa_group_messages', 'wa_group_sends', 'wa_group_exports',
                           'wa_newsletters', 'wa_newsletter_posts']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
