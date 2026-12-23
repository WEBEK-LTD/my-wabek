-- 574: AI videos and phone bot: complete totals, and campaigns that wait for their number.
--
-- 1. ai_video_campaigns.send_blocked_since / send_after / pause_reason, ai_videos.send_blocked_since:
--    when nothing can be sent (number disconnected, WhatsApp down, message limit reached) the
--    videos stay "ready" and are tried again with growing pauses. After 24 hours the campaign
--    pauses with the reason, instead of ending as "completed" with nothing sent.
-- 2. ai_video_campaign_counts(), ai_video_template_stats(), voice_call_stats(),
--    voice_number_usage(): the dashboard added these up from at most 1,000 rows (the limit of
--    one answer of the data API), so busy accounts saw too low numbers.
-- 3. ai_video_campaign_cancel(): cancels the open videos in one step and says how many queued
--    ones there were per month, so that the quota of all of them is given back (not only of 1,000).
--
-- Additive and idempotent.

ALTER TABLE public.ai_video_campaigns ADD COLUMN IF NOT EXISTS pause_reason text;
ALTER TABLE public.ai_video_campaigns ADD COLUMN IF NOT EXISTS send_blocked_since timestamptz;
ALTER TABLE public.ai_video_campaigns ADD COLUMN IF NOT EXISTS send_after timestamptz;
ALTER TABLE public.ai_videos ADD COLUMN IF NOT EXISTS send_blocked_since timestamptz;

CREATE OR REPLACE FUNCTION public.ai_video_campaign_counts(p_user uuid, p_campaigns uuid[])
RETURNS TABLE (campaign_id uuid, total bigint, queued bigint, rendering bigint, ready bigint, unsent bigint, sent bigint, failed bigint, viewed bigint)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT v.campaign_id, count(*),
    count(*) FILTER (WHERE v.status = 'queued'),
    count(*) FILTER (WHERE v.status = 'rendering'),
    count(*) FILTER (WHERE v.status IN ('ready', 'sending')),
    -- ready, with a phone number, and nobody asked to send them
    count(*) FILTER (WHERE v.status = 'ready' AND NOT v.send_requested AND v.phone IS NOT NULL),
    count(*) FILTER (WHERE v.status = 'sent'),
    count(*) FILTER (WHERE v.status = 'failed'),
    count(*) FILTER (WHERE v.views > 0)
  FROM ai_videos v WHERE v.user_id = p_user AND v.campaign_id = ANY (p_campaigns)
  GROUP BY v.campaign_id
$$;

CREATE OR REPLACE FUNCTION public.ai_video_template_stats(p_user uuid, p_templates uuid[])
RETURNS TABLE (template_id uuid, videos bigint, sent bigint, viewed bigint)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT v.template_id, count(*), count(*) FILTER (WHERE v.status = 'sent'), count(*) FILTER (WHERE v.views > 0)
  FROM ai_videos v WHERE v.user_id = p_user AND v.template_id = ANY (p_templates)
  GROUP BY v.template_id
$$;

-- p_owners / p_branches: only calls of customers of those people / branches (NULL = all calls).
CREATE OR REPLACE FUNCTION public.voice_call_stats(p_user uuid, p_since timestamptz, p_owners uuid[] DEFAULT NULL, p_branches uuid[] DEFAULT NULL)
RETURNS TABLE (calls bigint, minutes bigint, resolved bigint, booked bigint, handed_off bigint, avg_seconds integer)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT count(*), coalesce(sum(c.billable_minutes), 0)::bigint,
    count(*) FILTER (WHERE c.outcome IN ('booked', 'order', 'lead', 'answered')),
    count(*) FILTER (WHERE c.outcome IN ('booked', 'order')),
    count(*) FILTER (WHERE c.outcome IN ('forwarded', 'callback', 'voicemail')),
    coalesce(round(avg(coalesce(c.duration_seconds, 0))), 0)::integer
  FROM voice_calls c
  WHERE c.user_id = p_user AND c.started_at >= p_since
    AND ((p_owners IS NULL AND p_branches IS NULL) OR EXISTS (
      SELECT 1 FROM contacts k WHERE k.id = c.contact_id
        AND (p_owners IS NULL OR k.owner_id = ANY (p_owners))
        AND (p_branches IS NULL OR k.branch_id = ANY (p_branches))))
$$;

CREATE OR REPLACE FUNCTION public.voice_number_usage(p_user uuid, p_since timestamptz)
RETURNS TABLE (number_id uuid, calls bigint, minutes bigint)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT c.number_id, count(*), coalesce(sum(c.billable_minutes), 0)::bigint
  FROM voice_calls c WHERE c.user_id = p_user AND c.started_at >= p_since AND c.number_id IS NOT NULL
  GROUP BY c.number_id
$$;

CREATE OR REPLACE FUNCTION public.ai_video_campaign_cancel(p_user uuid, p_campaign uuid)
RETURNS TABLE (usage_month date, queued bigint)
LANGUAGE plpgsql SET search_path = public AS $$
#variable_conflict use_column
BEGIN
  UPDATE ai_video_campaigns SET status = 'cancelled', completed_at = now(), updated_at = now(), pause_reason = NULL, send_blocked_since = NULL, send_after = NULL
    WHERE id = p_campaign AND user_id = p_user AND status <> 'cancelled';
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE ai_videos SET send_requested = false, updated_at = now() WHERE campaign_id = p_campaign AND status = 'ready' AND send_requested;
  UPDATE ai_videos SET status = 'cancelled', send_requested = false, next_poll_at = NULL, updated_at = now() WHERE campaign_id = p_campaign AND status = 'rendering';
  -- Queued videos never reached a provider: their quota goes back.
  RETURN QUERY
    WITH q AS (
      UPDATE ai_videos v SET status = 'cancelled', send_requested = false, next_poll_at = NULL, updated_at = now()
      WHERE v.campaign_id = p_campaign AND v.status = 'queued' RETURNING v.usage_month AS m
    ) SELECT q.m, count(*) FROM q WHERE q.m IS NOT NULL GROUP BY q.m;
END
$$;

REVOKE ALL ON FUNCTION public.ai_video_campaign_counts(uuid, uuid[]), public.ai_video_template_stats(uuid, uuid[]),
  public.voice_call_stats(uuid, timestamptz, uuid[], uuid[]), public.voice_number_usage(uuid, timestamptz),
  public.ai_video_campaign_cancel(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_video_campaign_counts(uuid, uuid[]), public.ai_video_template_stats(uuid, uuid[]),
  public.voice_call_stats(uuid, timestamptz, uuid[], uuid[]), public.voice_number_usage(uuid, timestamptz),
  public.ai_video_campaign_cancel(uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
