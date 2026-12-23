-- 436: landing pages: what visitors see is a full copy, and statistics are
-- counted in the database. Additive, idempotent. Run before the release that
-- reads published_title / published_kind / published_language.
--
-- title, kind and language of a page were read straight from the draft, so a
-- change nobody published was live at once (and another kind broke the link).

ALTER TABLE public.landing_pages ADD COLUMN IF NOT EXISTS published_title    text;
ALTER TABLE public.landing_pages ADD COLUMN IF NOT EXISTS published_kind     text;
ALTER TABLE public.landing_pages ADD COLUMN IF NOT EXISTS published_language text;

-- Pages published before: visitors go on seeing what they see today.
UPDATE public.landing_pages
   SET published_title = title, published_kind = kind, published_language = language
 WHERE published_blocks IS NOT NULL AND published_kind IS NULL;

-- Visits, clicks and leads of a page since p_since: per UTC day and kind, the
-- ten most clicked targets and the ten biggest sources of visits.
CREATE OR REPLACE FUNCTION public.landing_page_report(p_page uuid, p_user uuid, p_since timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH e AS (
    SELECT kind, block_id, target, referrer, utm, (created_at AT TIME ZONE 'utc')::date AS day
      FROM public.landing_page_events
     WHERE page_id = p_page AND user_id = p_user AND created_at >= p_since
  )
  SELECT jsonb_build_object(
    'days', COALESCE((SELECT jsonb_agg(jsonb_build_object('day', day, 'kind', kind, 'n', n)) FROM (
      SELECT day, kind, count(*) AS n FROM e GROUP BY day, kind) d), '[]'::jsonb),
    'blocks', COALESCE((SELECT jsonb_agg(jsonb_build_object('key', key, 'n', n) ORDER BY n DESC, key) FROM (
      SELECT block_id || COALESCE(':' || NULLIF(target, ''), '') AS key, count(*) AS n
        FROM e WHERE kind = 'click' AND block_id IS NOT NULL GROUP BY 1 ORDER BY n DESC, key LIMIT 10) b), '[]'::jsonb),
    'sources', COALESCE((SELECT jsonb_agg(jsonb_build_object('source', source, 'n', n) ORDER BY n DESC, source) FROM (
      SELECT COALESCE(NULLIF(utm->>'source', ''),
                      NULLIF(regexp_replace(substring(lower(referrer) FROM '^[a-z][a-z0-9+.-]*://(?:[^/?#@]*@)?([^/:?#]+)'), '^www\.', ''), ''),
                      'direct') AS source, count(*) AS n
        FROM e WHERE kind = 'view' GROUP BY 1 ORDER BY n DESC, source LIMIT 10) s), '[]'::jsonb)
  )
$$;
REVOKE ALL ON FUNCTION public.landing_page_report(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.landing_page_report(uuid, uuid, timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
