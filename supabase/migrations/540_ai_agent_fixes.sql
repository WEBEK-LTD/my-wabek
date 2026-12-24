-- 540: AI agent, coaching totals, product search (safe to run again).
--   * ai_agent_configs.pipeline_id follows the pipeline: deleted -> the default pipeline is used.
--   * ai_search_products(): products by the words of a customer's message, in the whole catalog.
--   * ai_coaching_totals(): scores per person for the whole period (the list only holds 50).

-- ── The agent's pipeline ─────────────────────────────────────────────────────
UPDATE public.ai_agent_configs c SET pipeline_id = NULL
 WHERE c.pipeline_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.crm_pipelines p WHERE p.id = c.pipeline_id AND p.user_id = c.user_id);
ALTER TABLE public.ai_agent_configs DROP CONSTRAINT IF EXISTS ai_agent_configs_pipeline_id_fkey;
ALTER TABLE public.ai_agent_configs ADD CONSTRAINT ai_agent_configs_pipeline_id_fkey
  FOREIGN KEY (pipeline_id) REFERENCES public.crm_pipelines(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_ai_agent_configs_pipeline ON public.ai_agent_configs (pipeline_id) WHERE pipeline_id IS NOT NULL;

-- ── Product search ───────────────────────────────────────────────────────────
-- The same spelling rules as normalizeText() in lib/crm-support/kb-search.ts.
CREATE OR REPLACE FUNCTION public.search_text(p text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT translate(regexp_replace(normalize(lower(coalesce(p, '')), NFKD), '[\u0300-\u036f\u064b-\u065f\u0670\u0640]', '', 'g'), 'ىةı', 'يهi')
$$;

-- p_words are already normalised. A word in the name counts three times.
CREATE OR REPLACE FUNCTION public.ai_search_products(p_user uuid, p_words text[], p_limit integer DEFAULT 60)
RETURNS TABLE (id uuid, name text, description text, category text, price numeric, currency text, track_inventory boolean, stock_qty integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT h.id, h.name, h.description, h.category, h.price, h.currency, h.track_inventory, h.stock_qty
    FROM (
      SELECT p.*, (SELECT count(*) FILTER (WHERE position(w IN t.title) > 0) * 3 + count(*) FILTER (WHERE position(w IN t.body) > 0)
                     FROM unnest(p_words) w WHERE length(w) > 1) AS hits
        FROM commerce_products p
        CROSS JOIN LATERAL (SELECT search_text(p.name || ' ' || coalesce(p.sku, '')) AS title,
                                   search_text(coalesce(p.category, '') || ' ' || left(coalesce(p.description, ''), 500)) AS body OFFSET 0) t
       WHERE p.user_id = p_user AND p.is_active
    ) h
   WHERE h.hits > 0
   ORDER BY h.hits DESC, h.updated_at DESC
   LIMIT least(greatest(p_limit, 1), 200)
$$;

-- ── Coaching totals ──────────────────────────────────────────────────────────
-- p_agent: one person; p_instances: only replies on these numbers (NULL = all).
CREATE OR REPLACE FUNCTION public.ai_coaching_totals(p_user uuid, p_since timestamptz, p_agent uuid DEFAULT NULL, p_instances uuid[] DEFAULT NULL)
RETURNS TABLE (agent_id uuid, replies integer, overall integer, speed integer, tone integer, accuracy integer, upsell_missed integer, median_response_seconds integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.agent_id, count(*)::int, round(avg(s.overall))::int, round(avg(s.speed_score))::int, round(avg(s.tone_score))::int, round(avg(s.accuracy_score))::int,
         (count(*) FILTER (WHERE s.upsell_missed))::int,
         round((percentile_cont(0.5) WITHIN GROUP (ORDER BY s.response_seconds))::numeric)::int
    FROM ai_reply_scores s
   WHERE s.user_id = p_user AND s.created_at >= p_since
     AND (p_agent IS NULL OR s.agent_id = p_agent)
     AND (p_instances IS NULL OR EXISTS (SELECT 1 FROM messages m WHERE m.id = s.message_id AND m.instance_id = ANY (p_instances)))
   GROUP BY s.agent_id
$$;

REVOKE ALL ON FUNCTION public.search_text(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_search_products(uuid, text[], integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_coaching_totals(uuid, timestamptz, uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_text(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_search_products(uuid, text[], integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_coaching_totals(uuid, timestamptz, uuid, uuid[]) TO service_role;

NOTIFY pgrst, 'reload schema';
