-- 233: CRM insights — churn risk, revenue forecast, RFM segments, customer
-- lifetime value (roadmap #90, #91). Transparent statistics, no black box:
-- every score is stored with the drivers that produced it.
--
--  * crm_customer_insights — one row per contact with orders (commerce
--    orders + COD / store orders): recency, frequency, monetary value, RFM
--    scores (1–5) and segment, historical and predicted 12-month CLV, churn
--    risk 0–100 with its drivers. Recomputed nightly and on demand
--    (lib/insights/compute.ts).
--  * contacts.rfm_segment / contacts.churn_risk — copies of the latest
--    values so segments, campaign audiences and the contacts list can filter
--    on them (lib/segments.ts, lib/crm/query.ts).
--  * crm_insight_runs — one row per computation: revenue forecast with its
--    confidence band and drivers, segment counts.
--  * crm_insights_settings — per account: automatic "at risk" lifecycle
--    update and its threshold, photo recommendation mode.
--  * insights_* SQL functions — per-contact aggregates computed in the
--    database (service role only).
--
-- RLS on, no policies (service role only). Additive and idempotent.

CREATE TABLE IF NOT EXISTS public.crm_customer_insights (
  id               uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid          NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id       uuid          NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  orders_count     integer       NOT NULL DEFAULT 0,
  revenue          numeric(16,3) NOT NULL DEFAULT 0,
  avg_order_value  numeric(16,3) NOT NULL DEFAULT 0,
  first_order_at   timestamptz,
  last_order_at    timestamptz,
  recency_days     integer,
  avg_gap_days     numeric(10,2),
  r_score          smallint      CHECK (r_score IS NULL OR r_score BETWEEN 1 AND 5),
  f_score          smallint      CHECK (f_score IS NULL OR f_score BETWEEN 1 AND 5),
  m_score          smallint      CHECK (m_score IS NULL OR m_score BETWEEN 1 AND 5),
  rfm_segment      text,
  clv_historical   numeric(16,3) NOT NULL DEFAULT 0,
  clv_predicted    numeric(16,3) NOT NULL DEFAULT 0,
  churn_risk       smallint      NOT NULL DEFAULT 0 CHECK (churn_risk BETWEEN 0 AND 100),
  churn_level      text          NOT NULL DEFAULT 'low' CHECK (churn_level IN ('low', 'medium', 'high')),
  -- [{ key, points, value }] — what added (or removed) risk points
  churn_drivers    jsonb         NOT NULL DEFAULT '[]'::jsonb,
  computed_at      timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (contact_id)
);
CREATE INDEX IF NOT EXISTS idx_crm_customer_insights_user_risk ON public.crm_customer_insights (user_id, churn_risk DESC);
CREATE INDEX IF NOT EXISTS idx_crm_customer_insights_user_segment ON public.crm_customer_insights (user_id, rfm_segment);
CREATE INDEX IF NOT EXISTS idx_crm_customer_insights_user_clv ON public.crm_customer_insights (user_id, clv_predicted DESC);

ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS rfm_segment text;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS churn_risk  smallint;
DO $$ BEGIN
  ALTER TABLE public.contacts ADD CONSTRAINT contacts_rfm_segment_chk CHECK (rfm_segment IS NULL OR rfm_segment IN (
    'champions', 'loyal', 'potential_loyalists', 'new_customers', 'promising', 'need_attention',
    'about_to_sleep', 'at_risk', 'cant_lose', 'hibernating', 'lost'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.contacts ADD CONSTRAINT contacts_churn_risk_chk CHECK (churn_risk IS NULL OR churn_risk BETWEEN 0 AND 100);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS idx_contacts_user_rfm   ON public.contacts (user_id, rfm_segment) WHERE rfm_segment IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contacts_user_churn ON public.contacts (user_id, churn_risk DESC) WHERE churn_risk IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.crm_insight_runs (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  trigger      text        NOT NULL DEFAULT 'scheduled' CHECK (trigger IN ('scheduled', 'manual', 'api')),
  customers    integer     NOT NULL DEFAULT 0,
  currency     text,
  forecast     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  segments     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  stats        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  marked_at_risk integer   NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_insight_runs_user ON public.crm_insight_runs (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.crm_insights_settings (
  user_id             uuid        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  auto_at_risk        boolean     NOT NULL DEFAULT false,
  at_risk_threshold   smallint    NOT NULL DEFAULT 70 CHECK (at_risk_threshold BETWEEN 30 AND 100),
  photo_mode          text        NOT NULL DEFAULT 'off' CHECK (photo_mode IN ('off', 'suggest', 'auto')),
  photo_max_products  smallint    NOT NULL DEFAULT 3 CHECK (photo_max_products BETWEEN 1 AND 5),
  photo_min_score     smallint    NOT NULL DEFAULT 35 CHECK (photo_min_score BETWEEN 5 AND 95),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.crm_customer_insights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_insight_runs      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_insights_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.crm_customer_insights, public.crm_insight_runs, public.crm_insights_settings FROM anon, authenticated;
GRANT ALL ON TABLE public.crm_customer_insights, public.crm_insight_runs, public.crm_insights_settings TO service_role;

-- ── Aggregates ───────────────────────────────────────────────────────────────
-- Orders of an account, attributed to a contact (by contact_id, else by the
-- digits of the phone). Commerce orders count in the account's base currency
-- (total / exchange_rate); COD / store orders (crm_orders) as recorded, and
-- not when the same store order is also a commerce order (external_id).
CREATE OR REPLACE FUNCTION public.insights_orders(p_user uuid)
RETURNS TABLE (contact_id uuid, ordered_at timestamptz, amount numeric, recurring boolean)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT COALESCE(co.contact_id, (
           SELECT c.id FROM contacts c
            WHERE c.user_id = co.user_id AND co.customer_phone IS NOT NULL
              AND c.phone = regexp_replace(co.customer_phone, '\D', '', 'g')
            LIMIT 1)) AS contact_id,
         co.created_at,
         (co.total / NULLIF(co.exchange_rate, 0))::numeric,
         co.subscription_id IS NOT NULL
    FROM commerce_orders co
   WHERE co.user_id = p_user AND co.status NOT IN ('cancelled', 'returned')
  UNION ALL
  SELECT COALESCE(xo.contact_id, (
           SELECT c.id FROM contacts c
            WHERE c.user_id = xo.user_id AND c.phone = regexp_replace(xo.phone, '\D', '', 'g')
            LIMIT 1)),
         xo.created_at,
         xo.total::numeric,
         false
    FROM crm_orders xo
   WHERE xo.user_id = p_user
     AND xo.status NOT IN ('cancelled', 'failed', 'flagged', 'no_answer')
     AND NOT (xo.external_id IS NOT NULL AND EXISTS (
           SELECT 1 FROM commerce_orders co2
            WHERE co2.user_id = xo.user_id AND co2.external_id = xo.external_id))
$$;

-- Per contact: order count, revenue, first / last order, orders in the last
-- 90 days and in the 90 days before.
CREATE OR REPLACE FUNCTION public.insights_customer_stats(p_user uuid)
RETURNS TABLE (contact_id uuid, orders_count integer, revenue numeric, first_order_at timestamptz,
               last_order_at timestamptz, orders_90 integer, orders_prev_90 integer)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT o.contact_id,
         count(*)::integer,
         COALESCE(sum(o.amount), 0),
         min(o.ordered_at),
         max(o.ordered_at),
         (count(*) FILTER (WHERE o.ordered_at >= now() - interval '90 days'))::integer,
         (count(*) FILTER (WHERE o.ordered_at <  now() - interval '90 days'
                             AND o.ordered_at >= now() - interval '180 days'))::integer
    FROM public.insights_orders(p_user) o
   WHERE o.contact_id IS NOT NULL
   GROUP BY o.contact_id
$$;

-- Revenue per calendar month (UTC) for the last p_months full months plus
-- the current one; recurring = orders created by a commerce subscription.
CREATE OR REPLACE FUNCTION public.insights_monthly_revenue(p_user uuid, p_months integer DEFAULT 6)
RETURNS TABLE (month date, orders integer, revenue numeric, recurring_revenue numeric)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT date_trunc('month', o.ordered_at AT TIME ZONE 'UTC')::date,
         count(*)::integer,
         COALESCE(sum(o.amount) FILTER (WHERE NOT o.recurring), 0),
         COALESCE(sum(o.amount) FILTER (WHERE o.recurring), 0)
    FROM public.insights_orders(p_user) o
   WHERE o.ordered_at >= date_trunc('month', now() AT TIME ZONE 'UTC') - make_interval(months => GREATEST(1, LEAST(p_months, 24)))
   GROUP BY 1
   ORDER BY 1
$$;

-- Per contact: inbound messages in the last 30 days and in days 31–90,
-- outbound messages in the last 30 days, last inbound message.
CREATE OR REPLACE FUNCTION public.insights_message_stats(p_user uuid)
RETURNS TABLE (contact_id uuid, in_30 integer, in_31_90 integer, out_30 integer, last_inbound_at timestamptz)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT m.contact_id,
         (count(*) FILTER (WHERE m.direction = 'inbound'  AND m.created_at >= now() - interval '30 days'))::integer,
         (count(*) FILTER (WHERE m.direction = 'inbound'  AND m.created_at <  now() - interval '30 days'))::integer,
         (count(*) FILTER (WHERE m.direction = 'outbound' AND m.created_at >= now() - interval '30 days'))::integer,
         max(m.created_at) FILTER (WHERE m.direction = 'inbound')
    FROM messages m
   WHERE m.user_id = p_user AND m.contact_id IS NOT NULL AND m.created_at >= now() - interval '90 days'
   GROUP BY m.contact_id
$$;

-- Per contact: unresolved tickets (and how many breached their SLA), latest
-- answered CSAT / NPS survey in the last 180 days.
CREATE OR REPLACE FUNCTION public.insights_support_stats(p_user uuid)
RETURNS TABLE (contact_id uuid, open_tickets integer, breached_tickets integer, survey_kind text, survey_score integer)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  WITH t AS (
    SELECT h.contact_id,
           count(*)::integer AS open_tickets,
           (count(*) FILTER (WHERE h.sla_breached))::integer AS breached_tickets
      FROM helpdesk_tickets h
     WHERE h.user_id = p_user AND h.contact_id IS NOT NULL AND h.status NOT IN ('resolved', 'closed')
     GROUP BY h.contact_id
  ), s AS (
    SELECT DISTINCT ON (x.contact_id) x.contact_id, x.kind, x.score::integer AS score
      FROM helpdesk_surveys x
     WHERE x.user_id = p_user AND x.contact_id IS NOT NULL AND x.status = 'answered'
       AND x.score IS NOT NULL AND x.answered_at >= now() - interval '180 days'
     ORDER BY x.contact_id, x.answered_at DESC
  )
  SELECT COALESCE(t.contact_id, s.contact_id), COALESCE(t.open_tickets, 0), COALESCE(t.breached_tickets, 0), s.kind, s.score
    FROM t FULL OUTER JOIN s ON s.contact_id = t.contact_id
$$;

-- Copy the latest RFM segment / churn risk onto contacts (and clear contacts
-- that no longer have an insight row). Returns the number of contacts changed.
CREATE OR REPLACE FUNCTION public.insights_apply_contacts(p_user uuid)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE n1 integer; n2 integer;
BEGIN
  UPDATE contacts c
     SET rfm_segment = i.rfm_segment, churn_risk = i.churn_risk
    FROM crm_customer_insights i
   WHERE i.contact_id = c.id AND i.user_id = p_user AND c.user_id = p_user
     AND (c.rfm_segment IS DISTINCT FROM i.rfm_segment OR c.churn_risk IS DISTINCT FROM i.churn_risk);
  GET DIAGNOSTICS n1 = ROW_COUNT;
  UPDATE contacts c
     SET rfm_segment = NULL, churn_risk = NULL
   WHERE c.user_id = p_user AND (c.rfm_segment IS NOT NULL OR c.churn_risk IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM crm_customer_insights i WHERE i.contact_id = c.id);
  GET DIAGNOSTICS n2 = ROW_COUNT;
  RETURN n1 + n2;
END;
$$;

REVOKE ALL ON FUNCTION public.insights_apply_contacts(uuid)           FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.insights_apply_contacts(uuid)           TO service_role;
REVOKE ALL ON FUNCTION public.insights_orders(uuid)                   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.insights_customer_stats(uuid)           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.insights_monthly_revenue(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.insights_message_stats(uuid)            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.insights_support_stats(uuid)            FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.insights_orders(uuid)                   TO service_role;
GRANT EXECUTE ON FUNCTION public.insights_customer_stats(uuid)           TO service_role;
GRANT EXECUTE ON FUNCTION public.insights_monthly_revenue(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.insights_message_stats(uuid)            TO service_role;
GRANT EXECUTE ON FUNCTION public.insights_support_stats(uuid)            TO service_role;
