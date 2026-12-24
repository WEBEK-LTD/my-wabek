-- Email campaigns that send completely, Google reviews and review requests that count all rows.
--
-- 1. email_mkt_campaigns.enqueued_at: when the whole audience was stored. A run cut off in the
--    middle used to leave part of the audience out, and the campaign ended as "Sent".
--    Campaigns that already have recipients keep the list they have.
-- 2. email_mkt_campaigns.locked_until: one run at a time works on a campaign (runs start the
--    next one while work is left).
-- 3. email_mkt_sweep_cancelled(): rows a stopped campaign still had in hand become "skipped".
-- 4. email_mkt_totals(), contact_tag_counts(), google_review_stats(), review_request_totals():
--    figures over all rows (the pages added up the first 1,000, 300 or 200).
-- 5. google_reviews.seen_at / deleted_at and google_review_connections.pass_*: the import and
--    the check for reviews deleted on Google read all pages, in parts.
--
-- Additive and idempotent.

ALTER TABLE public.email_mkt_campaigns ADD COLUMN IF NOT EXISTS locked_until timestamptz;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'email_mkt_campaigns' AND column_name = 'enqueued_at') THEN
    ALTER TABLE public.email_mkt_campaigns ADD COLUMN enqueued_at timestamptz;
    UPDATE public.email_mkt_campaigns c SET enqueued_at = COALESCE(c.started_at, c.updated_at)
     WHERE c.status IN ('sending', 'paused_limit', 'sent', 'cancelled', 'failed')
       AND EXISTS (SELECT 1 FROM public.email_mkt_recipients r WHERE r.campaign_id = c.id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.email_mkt_sweep_cancelled()
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH done AS (
    UPDATE email_mkt_recipients r SET status = 'skipped', error = 'cancelled', updated_at = now()
      FROM email_mkt_campaigns c
     WHERE c.id = r.campaign_id AND c.status = 'cancelled' AND c.completed_at > now() - interval '3 days'
       AND (r.status = 'queued' OR (r.status = 'sending' AND r.updated_at < now() - interval '15 minutes'))
    RETURNING 1
  )
  SELECT count(*)::integer FROM done
$$;

CREATE OR REPLACE FUNCTION public.email_mkt_totals(p_owner uuid)
RETURNS TABLE(sent bigint, opened bigint, clicked bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*) FILTER (WHERE r.sent_at IS NOT NULL), count(*) FILTER (WHERE r.opened_at IS NOT NULL),
         count(*) FILTER (WHERE r.clicked_at IS NOT NULL)
    FROM email_mkt_recipients r JOIN email_mkt_campaigns c ON c.id = r.campaign_id
   WHERE r.user_id = p_owner AND c.deleted_at IS NULL
$$;

CREATE OR REPLACE FUNCTION public.contact_tag_counts(p_owner uuid, p_limit integer DEFAULT 500)
RETURNS TABLE(tag text, count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT t.tag, count(DISTINCT c.id)
    FROM contacts c CROSS JOIN LATERAL unnest(c.tags) AS t(tag)
   WHERE c.user_id = p_owner AND t.tag <> ''
   GROUP BY t.tag ORDER BY 2 DESC, 1 LIMIT LEAST(p_limit, 1000)
$$;

ALTER TABLE public.google_reviews ADD COLUMN IF NOT EXISTS seen_at timestamptz;
ALTER TABLE public.google_reviews ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE public.google_review_connections ADD COLUMN IF NOT EXISTS pass_started_at timestamptz;
ALTER TABLE public.google_review_connections ADD COLUMN IF NOT EXISTS pass_token text;
ALTER TABLE public.google_review_connections ADD COLUMN IF NOT EXISTS last_pass_at timestamptz;
COMMENT ON COLUMN public.google_review_connections.pass_token IS 'Next page of the pass over all reviews that is under way (NULL = from the first page).';
COMMENT ON COLUMN public.google_reviews.deleted_at IS 'No longer on Google: a complete pass did not meet it, or Google answered 404 for it.';

CREATE OR REPLACE FUNCTION public.google_review_stats(p_user uuid, p_location text, p_threshold integer)
RETURNS TABLE(total bigint, average numeric, s1 bigint, s2 bigint, s3 bigint, s4 bigint, s5 bigint,
              replied bigint, new_this_month bigint, negative bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*), round(avg(r.star), 1),
         count(*) FILTER (WHERE r.star = 1), count(*) FILTER (WHERE r.star = 2), count(*) FILTER (WHERE r.star = 3),
         count(*) FILTER (WHERE r.star = 4), count(*) FILTER (WHERE r.star = 5),
         count(*) FILTER (WHERE r.reply IS NOT NULL),
         count(*) FILTER (WHERE r.review_created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),
         count(*) FILTER (WHERE r.star <= p_threshold)
    FROM google_reviews r
   WHERE r.user_id = p_user AND r.location_name = p_location AND r.deleted_at IS NULL
$$;

CREATE OR REPLACE FUNCTION public.review_request_totals(p_user uuid)
RETURNS TABLE(sent bigint, opened bigint, rated bigint, clicked bigint, feedback bigint, scheduled bigint, failed bigint, average numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*) FILTER (WHERE q.status NOT IN ('scheduled', 'failed', 'skipped')),
         count(*) FILTER (WHERE q.opened_at IS NOT NULL), count(*) FILTER (WHERE q.rating IS NOT NULL),
         count(*) FILTER (WHERE q.clicked_at IS NOT NULL), count(*) FILTER (WHERE q.feedback IS NOT NULL),
         count(*) FILTER (WHERE q.status = 'scheduled'), count(*) FILTER (WHERE q.status = 'failed'), round(avg(q.rating), 1)
    FROM review_requests q WHERE q.user_id = p_user
$$;

-- A request that failed was never sent.
UPDATE public.review_requests SET sent_at = NULL WHERE status = 'failed' AND sent_at IS NOT NULL;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['email_mkt_sweep_cancelled()', 'email_mkt_totals(uuid)', 'contact_tag_counts(uuid, integer)',
                           'google_review_stats(uuid, text, integer)', 'review_request_totals(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
