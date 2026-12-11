-- 250: CRM channels — unified inbox for more channels (#107).
-- Additive and idempotent. WhatsApp keeps working unchanged:
--   * messages.channel / conversation_assignments.channel default to 'whatsapp',
--     so every existing row and every existing insert stays WhatsApp;
--   * messages.instance_id becomes nullable ONLY for non-WhatsApp rows
--     (CHECK channel <> 'whatsapp' OR instance_id IS NOT NULL);
--   * inbox_unread_counts() and crm_merge_contacts() keep their signatures and
--     their WhatsApp results; they only learn to keep channel threads apart.
--
--   channel_accounts    one connected Instagram account / Facebook Page /
--                       Telegram bot / SMS number / email mailbox per row
--   channel_identities  who a contact is on each channel (PSID, IGSID,
--                       Telegram chat id, phone, email) — merged with the
--                       contact by crm_merge_contacts

-- ── 1. Connected channel accounts ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.channel_accounts (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  channel         text        NOT NULL CHECK (channel IN ('instagram', 'messenger', 'telegram', 'sms', 'email')),
  provider        text        NOT NULL CHECK (provider IN ('meta', 'telegram', 'twilio', 'infobip', 'email')),
  name            text        NOT NULL DEFAULT '',
  -- Page id / Instagram account id / bot id / sender number / mailbox address
  external_id     text        NOT NULL,
  -- Non-secret settings (username, page name, inbound provider, sender id …)
  config          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  -- Secrets sealed with lib/secret-box (page token, bot token, API keys)
  secrets         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  -- Unguessable part of this account's inbound webhook URL (Telegram / SMS / email)
  webhook_token   text        NOT NULL DEFAULT encode(gen_random_bytes(24), 'hex'),
  status          text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'error', 'disabled')),
  last_error      text,
  last_inbound_at timestamptz,
  created_by      uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS channel_accounts_user_channel_ext_uniq ON public.channel_accounts (user_id, channel, external_id);
CREATE UNIQUE INDEX IF NOT EXISTS channel_accounts_webhook_token_uniq ON public.channel_accounts (webhook_token);
CREATE INDEX IF NOT EXISTS idx_channel_accounts_user ON public.channel_accounts (user_id);
-- Meta webhooks arrive per Page / Instagram account id
CREATE INDEX IF NOT EXISTS idx_channel_accounts_channel_ext ON public.channel_accounts (channel, external_id);
CREATE INDEX IF NOT EXISTS idx_channel_accounts_created_by ON public.channel_accounts (created_by) WHERE created_by IS NOT NULL;

-- ── 2. A contact's identities on the channels ────────────────────────────────
CREATE TABLE IF NOT EXISTS public.channel_identities (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id         uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  channel            text        NOT NULL CHECK (channel IN ('instagram', 'messenger', 'telegram', 'sms', 'email')),
  channel_account_id uuid        REFERENCES public.channel_accounts(id) ON DELETE CASCADE,
  -- PSID / IGSID (scoped to the Page) · Telegram chat id · E.164 digits · email
  external_id        text        NOT NULL,
  display_name       text,
  username           text,
  profile            jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_seen_at       timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS channel_identities_account_ext_uniq ON public.channel_identities (channel_account_id, external_id);
CREATE INDEX IF NOT EXISTS idx_channel_identities_user ON public.channel_identities (user_id);
CREATE INDEX IF NOT EXISTS idx_channel_identities_contact ON public.channel_identities (contact_id);

-- ── 3. Channel dimension on messages and conversations ───────────────────────
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'whatsapp';
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS channel_account_id uuid REFERENCES public.channel_accounts(id) ON DELETE SET NULL;
ALTER TABLE public.messages ALTER COLUMN instance_id DROP NOT NULL;
-- NOT VALID: enforced for new rows without scanning the existing (all-WhatsApp) table.
DO $$ BEGIN
  ALTER TABLE public.messages ADD CONSTRAINT messages_channel_chk
    CHECK (channel IN ('whatsapp', 'instagram', 'messenger', 'telegram', 'sms', 'email')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.messages ADD CONSTRAINT messages_whatsapp_instance_chk
    CHECK (channel <> 'whatsapp' OR instance_id IS NOT NULL) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS idx_messages_channel_account ON public.messages (channel_account_id, created_at DESC) WHERE channel_account_id IS NOT NULL;

ALTER TABLE public.conversation_assignments ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'whatsapp';
ALTER TABLE public.conversation_assignments ADD COLUMN IF NOT EXISTS channel_account_id uuid REFERENCES public.channel_accounts(id) ON DELETE SET NULL;
DO $$ BEGIN
  ALTER TABLE public.conversation_assignments ADD CONSTRAINT conversation_assignments_channel_chk
    CHECK (channel IN ('whatsapp', 'instagram', 'messenger', 'telegram', 'sms', 'email')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- One conversation per contact per channel account (WhatsApp keeps 022's unique key).
CREATE UNIQUE INDEX IF NOT EXISTS conversation_assignments_owner_contact_channel_acct_uniq
  ON public.conversation_assignments (owner_id, contact_id, channel_account_id) WHERE channel_account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_conv_channel_account ON public.conversation_assignments (channel_account_id) WHERE channel_account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_conv_owner_channel ON public.conversation_assignments (owner_id, channel, last_message_at DESC) WHERE channel <> 'whatsapp';

-- ── 4. Unread counts: a channel thread counts only its own messages ──────────
-- Same signature and WhatsApp results as 047, except that a WhatsApp
-- conversation no longer counts messages that arrived on another channel.
CREATE OR REPLACE FUNCTION public.inbox_unread_counts(p_owner uuid, p_instances uuid[] DEFAULT NULL)
RETURNS TABLE (conversation_id uuid, instance_id uuid, contact_id uuid, unread bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT ca.id, ca.instance_id, ca.contact_id, count(m.id)
  FROM public.conversation_assignments ca
  JOIN public.messages m
    ON m.user_id = ca.owner_id
   AND m.contact_id = ca.contact_id
   AND (ca.instance_id IS NULL OR m.instance_id = ca.instance_id)
   AND (CASE WHEN ca.channel_account_id IS NULL THEN m.channel = 'whatsapp'
             ELSE m.channel_account_id = ca.channel_account_id END)
   AND m.direction = 'inbound'
   AND m.created_at > COALESCE(ca.last_read_at, '-infinity'::timestamptz)
  WHERE ca.owner_id = p_owner
    AND ca.status <> 'spam'
    AND (p_instances IS NULL OR ca.instance_id = ANY (p_instances))
  GROUP BY ca.id, ca.instance_id, ca.contact_id
$$;
REVOKE ALL ON FUNCTION public.inbox_unread_counts(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_unread_counts(uuid, uuid[]) TO service_role;

-- ── 5. Merging contacts keeps channel threads apart and moves identities ─────
-- Same as 110's crm_merge_contacts, plus: conversations are matched on
-- (instance_id, channel_account_id) — two channel conversations without a
-- WhatsApp number are no longer folded into one — and the merged contact's
-- channel identities move to the primary contact before it is deleted.
CREATE OR REPLACE FUNCTION public.crm_merge_contacts(p_owner uuid, p_primary uuid, p_other uuid, p_by uuid, p_patch jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  snap   jsonb;
  conv   record;
  target uuid;
BEGIN
  IF p_primary = p_other THEN RAISE EXCEPTION 'crm_merge: same contact'; END IF;
  PERFORM 1 FROM contacts WHERE id = p_primary AND user_id = p_owner FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'crm_merge: contact not found'; END IF;
  SELECT to_jsonb(c) INTO snap FROM contacts c WHERE c.id = p_other AND c.user_id = p_owner FOR UPDATE;
  IF snap IS NULL THEN RAISE EXCEPTION 'crm_merge: contact not found'; END IF;

  FOR conv IN SELECT id, instance_id, channel_account_id, last_message_at FROM conversation_assignments WHERE owner_id = p_owner AND contact_id = p_other LOOP
    target := NULL;
    SELECT id INTO target FROM conversation_assignments
     WHERE owner_id = p_owner AND contact_id = p_primary
       AND instance_id IS NOT DISTINCT FROM conv.instance_id
       AND channel_account_id IS NOT DISTINCT FROM conv.channel_account_id
     LIMIT 1;
    IF target IS NULL THEN
      UPDATE conversation_assignments SET contact_id = p_primary WHERE id = conv.id;
    ELSE
      UPDATE crm_tasks SET conversation_id = target WHERE conversation_id = conv.id;
      UPDATE conversation_assignments
         SET last_message_at = GREATEST(last_message_at, conv.last_message_at)
       WHERE id = target;
      DELETE FROM conversation_assignments WHERE id = conv.id;
    END IF;
  END LOOP;

  -- Channel identities: the primary keeps its own on the same channel account.
  DELETE FROM channel_identities o
   WHERE o.user_id = p_owner AND o.contact_id = p_other
     AND EXISTS (SELECT 1 FROM channel_identities p
                  WHERE p.contact_id = p_primary
                    AND p.channel_account_id IS NOT DISTINCT FROM o.channel_account_id
                    AND p.external_id = o.external_id);
  UPDATE channel_identities SET contact_id = p_primary WHERE user_id = p_owner AND contact_id = p_other;

  UPDATE messages              SET contact_id = p_primary WHERE user_id = p_owner AND contact_id = p_other;
  UPDATE crm_tasks             SET contact_id = p_primary WHERE user_id = p_owner AND contact_id = p_other;
  UPDATE crm_notes             SET contact_id = p_primary WHERE user_id = p_owner AND contact_id = p_other;
  UPDATE crm_lifecycle_history SET contact_id = p_primary WHERE user_id = p_owner AND contact_id = p_other;
  BEGIN
    UPDATE ai_review_items SET contact_id = p_primary WHERE contact_id = p_other;
  EXCEPTION WHEN undefined_table OR undefined_column THEN NULL;
  END;

  DELETE FROM contacts WHERE id = p_other AND user_id = p_owner;

  UPDATE contacts SET
    name            = NULLIF(p_patch->>'name', ''),
    email           = NULLIF(p_patch->>'email', ''),
    tags            = COALESCE(ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_patch->'tags', '[]'::jsonb))), '{}'),
    variables       = COALESCE(p_patch->'variables', '{}'::jsonb),
    opted_out       = COALESCE((p_patch->>'opted_out')::boolean, opted_out),
    is_blocked      = COALESCE((p_patch->>'is_blocked')::boolean, is_blocked),
    lifecycle_stage = COALESCE(NULLIF(p_patch->>'lifecycle_stage', ''), lifecycle_stage),
    lead_score      = COALESCE((p_patch->>'lead_score')::integer, lead_score),
    owner_id        = NULLIF(p_patch->>'owner_id', '')::uuid,
    source          = COALESCE(source, NULLIF(p_patch->>'source', '')),
    source_detail   = CASE WHEN source IS NULL THEN p_patch->'source_detail' ELSE source_detail END,
    updated_at      = now()
  WHERE id = p_primary AND user_id = p_owner;

  INSERT INTO crm_merge_log (user_id, primary_contact_id, merged_contact_id, merged_snapshot, merged_by)
  VALUES (p_owner, p_primary, p_other, snap, p_by);
END;
$$;
REVOKE ALL ON FUNCTION public.crm_merge_contacts(uuid, uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_merge_contacts(uuid, uuid, uuid, uuid, jsonb) TO service_role;

-- ── 6. Lockdown: server-only tables ──────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['channel_accounts', 'channel_identities']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
