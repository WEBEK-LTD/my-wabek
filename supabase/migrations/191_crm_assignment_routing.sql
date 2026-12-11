-- ============================================================================
-- 191: Lead assignment (#30), routing rules (#33), no-reply alerts (#31),
-- member availability and shifts (#106).
--
-- Additive and idempotent: safe to run more than once. Server-only tables
-- (RLS on, no policies, service role only). Every row belongs to the account
-- owner (user_id = owner id); member_id is the person (owner or team member,
-- users.id).
-- ============================================================================

-- ── Routing rules (#33; country / language / source rules are #30) ──────────
-- match_type / match_config:
--   vip         {}                         lifecycle stage VIP or tag "vip"
--   high_value  { min_value }              open deals' total value ≥ min_value
--   keyword     { keywords: [..] }         the customer's message contains one
--   ad_source   {}                         first message came from a click-to-WhatsApp ad, or contact source = ad
--   country     { countries: ['SA', ..] }  from the phone number
--   language    { languages: ['ar', ..] }  detected from the message (or contact field "language")
--   source      { sources: ['store', ..] } contact source
--   tag         { tags: [..] }             contact has one of the tags
-- target_members: one person = always them; several = round-robin / load among them.
CREATE TABLE IF NOT EXISTS public.crm_routing_rules (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name            text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  position        integer     NOT NULL DEFAULT 0,
  is_active       boolean     NOT NULL DEFAULT true,
  match_type      text        NOT NULL CHECK (match_type IN ('vip', 'high_value', 'keyword', 'ad_source', 'country', 'language', 'source', 'tag')),
  match_config    jsonb       NOT NULL DEFAULT '{}'::jsonb,
  target_members  uuid[]      NOT NULL DEFAULT '{}',
  strategy        text        NOT NULL DEFAULT 'round_robin' CHECK (strategy IN ('round_robin', 'load')),
  set_priority    text        CHECK (set_priority IS NULL OR set_priority IN ('normal', 'high', 'urgent')),
  rr_cursor       uuid,
  hit_count       integer     NOT NULL DEFAULT 0,
  last_hit_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_routing_rules_user ON public.crm_routing_rules (user_id, position);

-- ── Assignment log (who got what, and why) ───────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_assignment_log (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  conversation_id  uuid        REFERENCES public.conversation_assignments(id) ON DELETE SET NULL,
  deal_id          uuid        REFERENCES public.crm_deals(id) ON DELETE SET NULL,
  contact_id       uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  member_id        uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  from_member_id   uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  reason           text        NOT NULL CHECK (reason IN ('rule', 'round_robin', 'load', 'reassign_left', 'automation')),
  rule_id          uuid        REFERENCES public.crm_routing_rules(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_assignment_log_user ON public.crm_assignment_log (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_assignment_log_conversation ON public.crm_assignment_log (conversation_id) WHERE conversation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_assignment_log_deal ON public.crm_assignment_log (deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_assignment_log_contact ON public.crm_assignment_log (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_assignment_log_member ON public.crm_assignment_log (member_id) WHERE member_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_assignment_log_from_member ON public.crm_assignment_log (from_member_id) WHERE from_member_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_assignment_log_rule ON public.crm_assignment_log (rule_id) WHERE rule_id IS NOT NULL;

-- ── No-reply watch (#31): one row per conversation waiting for our answer ───
CREATE TABLE IF NOT EXISTS public.crm_noreply_watch (
  conversation_id  uuid        PRIMARY KEY REFERENCES public.conversation_assignments(id) ON DELETE CASCADE,
  user_id          uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id       uuid        REFERENCES public.contacts(id) ON DELETE CASCADE,
  instance_id      uuid,
  waiting_since    timestamptz NOT NULL,            -- first unanswered customer message
  alert_due_at     timestamptz NOT NULL,
  alerted_at       timestamptz,
  alerted_to       uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  escalate_due_at  timestamptz,
  escalated_at     timestamptz,
  escalated_to     uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_noreply_watch_user ON public.crm_noreply_watch (user_id);
CREATE INDEX IF NOT EXISTS idx_crm_noreply_watch_contact ON public.crm_noreply_watch (contact_id);
CREATE INDEX IF NOT EXISTS idx_crm_noreply_watch_alert_due ON public.crm_noreply_watch (alert_due_at) WHERE alerted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_crm_noreply_watch_escalate_due ON public.crm_noreply_watch (escalate_due_at) WHERE escalated_at IS NULL AND escalate_due_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_noreply_watch_alerted_to ON public.crm_noreply_watch (alerted_to) WHERE alerted_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_noreply_watch_escalated_to ON public.crm_noreply_watch (escalated_to) WHERE escalated_to IS NOT NULL;

-- ── Availability (#106): "available" / "away" per person ────────────────────
-- No row = available.
CREATE TABLE IF NOT EXISTS public.crm_member_presence (
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  member_id   uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status      text        NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'away')),
  note        text        CHECK (note IS NULL OR char_length(note) <= 120),
  away_until  timestamptz,                         -- back to available automatically
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_crm_member_presence_member ON public.crm_member_presence (member_id);

-- ── Shifts (#106): weekly schedule per person ────────────────────────────────
-- days: [{open,start,end} × 7, Sunday first] in `timezone` (same shape as business hours).
CREATE TABLE IF NOT EXISTS public.crm_member_shifts (
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  member_id   uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  timezone    text        NOT NULL DEFAULT 'UTC',
  days        jsonb       NOT NULL,
  is_active   boolean     NOT NULL DEFAULT true,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_crm_member_shifts_member ON public.crm_member_shifts (member_id);

-- Open conversations per assignee (load balancing) in one round trip.
CREATE OR REPLACE FUNCTION public.crm_open_load(p_owner uuid, p_members uuid[])
RETURNS TABLE (member_id uuid, open_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT m.id, (
    SELECT count(*) FROM public.conversation_assignments ca
    WHERE ca.owner_id = p_owner AND ca.assigned_to = m.id AND ca.status IN ('open', 'pending')
  ) + (
    SELECT count(*) FROM public.crm_deals d
    WHERE d.user_id = p_owner AND d.owner_member_id = m.id AND d.status = 'open'
  )
  FROM unnest(p_members) AS m(id)
$$;

ALTER TABLE public.crm_routing_rules    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_assignment_log   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_noreply_watch    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_member_presence  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_member_shifts    ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.crm_routing_rules, public.crm_assignment_log, public.crm_noreply_watch, public.crm_member_presence, public.crm_member_shifts FROM anon, authenticated;
GRANT ALL ON TABLE public.crm_routing_rules, public.crm_assignment_log, public.crm_noreply_watch, public.crm_member_presence, public.crm_member_shifts TO service_role;
REVOKE ALL ON FUNCTION public.crm_open_load(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_open_load(uuid, uuid[]) TO service_role;
