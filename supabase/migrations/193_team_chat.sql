-- ============================================================================
-- 193: Internal team chat (#106) — channels and direct messages between the
-- people of one account (owner + active team members), with links to inbox
-- conversations, deals and contacts.
--
-- Additive and idempotent. Server-only tables (RLS on, service role only):
-- the dashboard reads them through /api/team-chat/* (requireAuth + plan
-- allow_team_chat) and polls for new messages.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.team_chat_channels (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,   -- account owner
  kind             text        NOT NULL DEFAULT 'channel' CHECK (kind IN ('channel', 'dm')),
  name             text        CHECK (name IS NULL OR char_length(name) BETWEEN 1 AND 60),
  topic            text        CHECK (topic IS NULL OR char_length(topic) <= 200),
  -- dm: the two people; channel: empty (every person of the account).
  members          uuid[]      NOT NULL DEFAULT '{}',
  dm_key           text,       -- dm: "<smaller uuid>:<larger uuid>"
  is_default       boolean     NOT NULL DEFAULT false,
  archived_at      timestamptz,
  created_by       uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  last_message_at  timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'dm' AND dm_key IS NOT NULL) OR (kind = 'channel' AND name IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_team_chat_channels_user ON public.team_chat_channels (user_id, last_message_at DESC NULLS LAST);
CREATE UNIQUE INDEX IF NOT EXISTS uq_team_chat_channels_dm ON public.team_chat_channels (user_id, dm_key) WHERE kind = 'dm';
CREATE UNIQUE INDEX IF NOT EXISTS uq_team_chat_channels_default ON public.team_chat_channels (user_id) WHERE is_default;
CREATE INDEX IF NOT EXISTS idx_team_chat_channels_created_by ON public.team_chat_channels (created_by) WHERE created_by IS NOT NULL;

-- refs: [{ type: 'conversation'|'deal'|'contact', id, label }] (≤ 5)
CREATE TABLE IF NOT EXISTS public.team_chat_messages (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  channel_id  uuid        NOT NULL REFERENCES public.team_chat_channels(id) ON DELETE CASCADE,
  author_id   uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  body        text        NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  refs        jsonb       NOT NULL DEFAULT '[]'::jsonb,
  mentions    uuid[]      NOT NULL DEFAULT '{}',
  edited_at   timestamptz,
  deleted_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_team_chat_messages_channel ON public.team_chat_messages (channel_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_team_chat_messages_user ON public.team_chat_messages (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_team_chat_messages_author ON public.team_chat_messages (author_id) WHERE author_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.team_chat_reads (
  channel_id    uuid        NOT NULL REFERENCES public.team_chat_channels(id) ON DELETE CASCADE,
  member_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  last_read_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_team_chat_reads_member ON public.team_chat_reads (member_id);
CREATE INDEX IF NOT EXISTS idx_team_chat_reads_user ON public.team_chat_reads (user_id);

-- Unread messages per channel for one person (messages by others after their read marker).
CREATE OR REPLACE FUNCTION public.team_chat_unread(p_owner uuid, p_member uuid)
RETURNS TABLE (channel_id uuid, unread bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.id, count(m.id)
  FROM public.team_chat_channels c
  LEFT JOIN public.team_chat_reads r ON r.channel_id = c.id AND r.member_id = p_member
  JOIN public.team_chat_messages m ON m.channel_id = c.id
   AND m.created_at > COALESCE(r.last_read_at, '-infinity'::timestamptz)
   AND m.deleted_at IS NULL
   AND m.author_id IS DISTINCT FROM p_member
  WHERE c.user_id = p_owner AND c.archived_at IS NULL
    AND (c.kind = 'channel' OR p_member = ANY (c.members))
  GROUP BY c.id
$$;

ALTER TABLE public.team_chat_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_chat_reads    ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.team_chat_channels, public.team_chat_messages, public.team_chat_reads FROM anon, authenticated;
GRANT ALL ON TABLE public.team_chat_channels, public.team_chat_messages, public.team_chat_reads TO service_role;
REVOKE ALL ON FUNCTION public.team_chat_unread(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.team_chat_unread(uuid, uuid) TO service_role;
