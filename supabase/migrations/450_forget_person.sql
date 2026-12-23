-- 450: Erase / anonymise removes a person everywhere (lib/governance/dsr.ts).
-- The API cleans every table that has a contact, phone or e-mail column; these
-- functions do what needs a search inside JSON or text, and tell which files
-- other records still use. Idempotent: safe to re-run.

-- p_ids    the contact first, then its records (deals, tasks, tickets, orders, ...)
-- p_words  digits of the phone, the placeholder of a contact without a phone, e-mails
-- p_name   the contact's name, only for notifications
-- Returns the number of rows deleted or cleaned.
CREATE OR REPLACE FUNCTION public.governance_forget(p_user uuid, p_part text, p_ids uuid[], p_words text[], p_name text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
SET statement_timeout TO '20s'
AS $$
DECLARE
  uuid_re CONSTANT text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  ids     text[]  := p_ids::text[];
  words   text[]  := ARRAY(SELECT lower(w) FROM unnest(p_words) w WHERE length(w) >= 6);
  word_re text    := (SELECT string_agg(regexp_replace(w, '([][*+?.^$(){}|\\-])', '\\\1', 'g'), '|') FROM unnest(words) w);
  name_re text    := CASE WHEN length(p_name) > 1 THEN '\m' || regexp_replace(lower(p_name), '([][*+?.^$(){}|\\-])', '\\\1', 'g') || '\M' END;
  readers uuid[]  := ARRAY(SELECT p_user UNION SELECT m.user_id FROM team_members m WHERE m.owner_id = p_user AND m.user_id IS NOT NULL);
  -- Without the members who also work for another account or have their own.
  own     uuid[]  := ARRAY(SELECT r FROM unnest(readers) r
                            WHERE r = p_user OR (NOT EXISTS (SELECT 1 FROM team_members o WHERE o.user_id = r AND o.owner_id <> p_user)
                                                 AND NOT EXISTS (SELECT 1 FROM contacts c WHERE c.user_id = r)));
  total   integer := 0;
  n       integer;
BEGIN
  IF p_part = 'bin' THEN
    DELETE FROM recycle_bin b
     WHERE b.user_id = p_user
       AND (b.entity_id = ANY (p_ids) OR b.data->>'contact_id' = ANY (ids) OR b.data->>'deal_id' = ANY (ids)
            -- the same person deleted before: same phone, or no phone at all and the same e-mail
            OR (b.entity_type = 'contact' AND CASE WHEN b.data->>'phone' ~ '^\+?[0-9]'
                  THEN regexp_replace(b.data->>'phone', '\D', '', 'g') = ANY (words)
                  ELSE lower(b.data->>'phone') = ANY (words) OR lower(b.data->>'email') = ANY (words) END));
    GET DIAGNOSTICS total = ROW_COUNT;

  ELSIF p_part = 'previews' THEN
    -- "New message" and AI notices name no record: they are found by the text or
    -- the name, right after the person wrote. Runs before the messages go.
    DELETE FROM notifications x
     USING messages m, unnest(readers) r
     WHERE m.user_id = p_user AND m.contact_id = p_ids[1] AND m.direction = 'inbound'
       AND x.user_id = r AND x.created_at BETWEEN m.created_at - interval '1 minute' AND m.created_at + interval '10 minutes'
       AND COALESCE(x.link, '') !~ uuid_re
       AND ((left(x.body, 40) = left(m.content, 40) AND x.created_at < m.created_at + interval '30 seconds')
            OR lower(concat_ws(' ', x.title, x.body)) ~ name_re);
    GET DIAGNOSTICS total = ROW_COUNT;

  ELSIF p_part = 'notifications' THEN
    DELETE FROM notifications x
     WHERE x.user_id = ANY (readers)
       AND (substring(x.link from uuid_re) = ANY (ids)
            OR (x.user_id = ANY (own) AND (
              lower(concat_ws(' ', x.title, x.body, x.link, x.params::text)) ~ word_re
              OR (p_name LIKE '%_ _%' AND COALESCE(x.link, '') !~ uuid_re AND lower(concat_ws(' ', x.title, x.body)) ~ name_re))));
    GET DIAGNOSTICS total = ROW_COUNT;

  ELSIF p_part = 'audit' THEN
    -- Who did what and when stays, without the values.
    UPDATE audit_events SET before = NULL, after = NULL, summary = NULL
     WHERE user_id = p_user AND entity_type <> 'privacy'
       AND (before IS NOT NULL OR after IS NOT NULL OR summary IS NOT NULL)
       AND (entity_id = ANY (ids) OR lower(concat_ws(' ', summary, before::text, after::text)) ~ word_re);
    GET DIAGNOSTICS total = ROW_COUNT;
    UPDATE crm_qw_audit SET detail = '{}'::jsonb WHERE user_id = p_user AND entity_id = ANY (p_ids) AND detail <> '{}'::jsonb;
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;

  ELSIF p_part = 'jobs' THEN
    -- Failed webhook deliveries, waiting bot and AI jobs.
    DELETE FROM webhook_deliveries w
     WHERE w.user_id = p_user
       AND (lower(w.payload::text) ~ word_re OR EXISTS (SELECT 1 FROM regexp_matches(w.payload::text, uuid_re, 'g') f WHERE f[1] = ANY (ids)));
    GET DIAGNOSTICS total = ROW_COUNT;
    DELETE FROM bot_scheduled_jobs j
     WHERE j.user_id = p_user
       AND (lower(j.payload::text) ~ word_re OR EXISTS (SELECT 1 FROM regexp_matches(j.payload::text, uuid_re, 'g') f WHERE f[1] = ANY (ids)));
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;
    DELETE FROM ai_jobs j
     WHERE j.user_id = p_user
       AND (lower(j.payload::text) ~ word_re OR EXISTS (SELECT 1 FROM regexp_matches(j.payload::text, uuid_re, 'g') f WHERE f[1] = ANY (ids)));
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;
    UPDATE integration_events SET detail = NULL WHERE user_id = p_user AND lower(detail) ~ word_re;
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;

  ELSIF p_part = 'mentions' THEN
    UPDATE link_clicks c SET contact_phone = NULL, ip_address = NULL, user_agent = NULL
      FROM tracked_links l
     WHERE l.id = c.link_id AND l.user_id = p_user
       AND (lower(c.contact_phone) = ANY (words) OR regexp_replace(c.contact_phone, '\D', '', 'g') = ANY (words));
    GET DIAGNOSTICS total = ROW_COUNT;
    -- Answers to a form by a contact that was deleted before.
    UPDATE lead_form_submissions SET data = '{}'::jsonb, page_url = NULL, referrer = NULL, ip_hash = NULL
     WHERE user_id = p_user AND contact_id IS NULL AND lower(data::text) ~ word_re;
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;
    -- What a message cost stays; the id WhatsApp gave it holds the number in encoded form.
    UPDATE message_costs c SET wa_message_id = 'anon-' || c.id
     WHERE c.user_id = p_user AND c.wa_message_id LIKE 'wamid.%'
       AND (c.contact_id = p_ids[1] OR c.message_id IN (
         SELECT m.id FROM messages m WHERE m.user_id = p_user AND m.contact_id IS NULL AND (m.to_phone = ANY (words) OR m.from_phone = ANY (words))));
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;
    UPDATE wa_groups g SET last_message_preview = NULL
     WHERE g.user_id = p_user AND g.last_message_preview IS NOT NULL
       AND (SELECT regexp_replace(m.sender_phone, '\D', '', 'g') FROM wa_group_messages m
             WHERE m.group_id = g.id ORDER BY m.created_at DESC LIMIT 1) = ANY (words);
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;
    UPDATE team_chat_messages t
       SET refs = (SELECT jsonb_agg(CASE WHEN e.r->>'id' = ANY (ids) THEN e.r || '{"label": "[removed]"}' ELSE e.r END ORDER BY e.k)
                     FROM jsonb_array_elements(t.refs) WITH ORDINALITY e(r, k))
     WHERE t.user_id = p_user AND jsonb_typeof(t.refs) = 'array'
       AND EXISTS (SELECT 1 FROM jsonb_array_elements(t.refs) x WHERE x->>'id' = ANY (ids) AND x->>'label' <> '[removed]');
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;
    UPDATE commission_payouts p
       SET lines = (SELECT jsonb_agg(CASE WHEN e.l->>'id' = ANY (ids) THEN e.l || '{"title": "[removed]"}' ELSE e.l END ORDER BY e.k)
                      FROM jsonb_array_elements(p.lines) WITH ORDINALITY e(l, k))
     WHERE p.user_id = p_user AND jsonb_typeof(p.lines) = 'array'
       AND EXISTS (SELECT 1 FROM jsonb_array_elements(p.lines) x WHERE x->>'id' = ANY (ids) AND x->>'title' <> '[removed]');
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;

  ELSE
    RAISE EXCEPTION 'unknown part %', p_part;
  END IF;
  RETURN total;
END $$;

REVOKE ALL ON FUNCTION public.governance_forget(uuid, text, uuid[], text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.governance_forget(uuid, text, uuid[], text[], text) TO service_role;

-- Which of the files sent to a person are also used somewhere else: another
-- chat, a group, a campaign, a page, a bot. Those stay in storage.
CREATE OR REPLACE FUNCTION public.governance_files_in_use(p_user uuid, p_contact uuid, p_urls text[])
RETURNS text[]
LANGUAGE plpgsql
STABLE
SET search_path = public
SET statement_timeout TO '20s'
AS $$
BEGIN
  RETURN ARRAY(
  SELECT media_url FROM messages WHERE user_id = p_user AND media_url = ANY (p_urls) AND contact_id IS DISTINCT FROM p_contact
  UNION
  SELECT external_url FROM contact_files WHERE user_id = p_user AND external_url = ANY (p_urls) AND contact_id <> p_contact
  UNION
  SELECT u.url
    FROM unnest(p_urls) AS u(url)
   WHERE EXISTS (
     SELECT 1 FROM (
       SELECT media_url AS body FROM wa_group_messages WHERE user_id = p_user AND direction = 'outbound'
       UNION ALL SELECT media_url FROM wa_group_sends WHERE user_id = p_user
       UNION ALL SELECT media_url FROM wa_newsletter_posts WHERE user_id = p_user
       UNION ALL SELECT concat_ws(' ', message, media_url) FROM campaigns WHERE user_id = p_user
       UNION ALL SELECT photo_url FROM business_cards WHERE user_id = p_user
       UNION ALL SELECT image_url FROM commerce_products WHERE user_id = p_user
       UNION ALL SELECT cover_url FROM crm_events WHERE user_id = p_user
       UNION ALL SELECT share_image_url FROM crm_wa_links WHERE user_id = p_user
       UNION ALL SELECT original_url FROM tracked_links WHERE user_id = p_user
       UNION ALL SELECT logo_url FROM appointment_settings WHERE user_id = p_user
       UNION ALL SELECT logo_url FROM portal_settings WHERE user_id = p_user
       UNION ALL SELECT concat_ws(' ', brand_logo, favicon_url) FROM white_label_settings WHERE user_id = p_user
       UNION ALL SELECT body FROM kb_articles WHERE user_id = p_user
       UNION ALL SELECT nodes::text FROM chatbot_flows WHERE user_id = p_user
       UNION ALL SELECT nodes::text FROM automation_flows WHERE user_id = p_user
       UNION ALL SELECT config::text FROM auto_campaigns WHERE user_id = p_user
       UNION ALL SELECT actions::text FROM crm_automation_rules WHERE user_id = p_user
       UNION ALL SELECT config::text FROM crm_sequence_steps WHERE user_id = p_user
       UNION ALL SELECT draft_graph::text FROM journeys WHERE user_id = p_user
       UNION ALL SELECT graph::text FROM journey_versions WHERE user_id = p_user
       UNION ALL SELECT flow_json::text FROM wa_flows WHERE user_id = p_user
       UNION ALL SELECT blocks::text FROM email_mkt_campaigns WHERE user_id = p_user
       UNION ALL SELECT concat_ws(' ', blocks::text, published_blocks::text) FROM landing_pages WHERE user_id = p_user
     ) c WHERE strpos(c.body, u.url) > 0));
END $$;

REVOKE ALL ON FUNCTION public.governance_files_in_use(uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.governance_files_in_use(uuid, uuid, text[]) TO service_role;

-- What the voice bot said is cached under a hash of the text: the files of these
-- calls are the ones made while they ran. A text said again is made again.
CREATE OR REPLACE FUNCTION public.governance_call_speech(p_user uuid, p_calls uuid[])
RETURNS text[]
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
BEGIN
  RETURN ARRAY(
    SELECT DISTINCT o.name
      FROM voice_calls v
      JOIN storage.objects o ON o.bucket_id = 'crm-files'
       AND o.name COLLATE "C" >= p_user::text || '/voicetts/' AND o.name COLLATE "C" < p_user::text || '/voicetts0'
       AND o.created_at BETWEEN v.started_at - interval '5 seconds' AND COALESCE(v.ended_at, v.started_at + interval '1 hour') + interval '5 seconds'
     WHERE v.user_id = p_user AND v.id = ANY (p_calls));
END $$;

REVOKE ALL ON FUNCTION public.governance_call_speech(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.governance_call_speech(uuid, uuid[]) TO service_role;

-- The first source of a contact is kept (110), but its details (order, form,
-- click id) must go when the contact is anonymised.
CREATE OR REPLACE FUNCTION public.contacts_keep_first_source()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.source IS NOT NULL THEN
    NEW.source := OLD.source;
    NEW.source_detail := CASE WHEN NEW.phone LIKE 'anon-%' THEN NULL ELSE OLD.source_detail END;
  END IF;
  RETURN NEW;
END;
$$;

-- Phones of people anonymised so far hold digits. Every send strips the other
-- characters, so what is left could be somebody's real number. Letters only,
-- one for one: they stay unique and a second run changes nothing.
UPDATE public.contacts SET phone = translate(phone, '0123456789', 'ghijklmnop'), source_detail = NULL
 WHERE phone LIKE 'anon-%' AND (phone ~ '[0-9]' OR source_detail IS NOT NULL);

NOTIFY pgrst, 'reload schema';
