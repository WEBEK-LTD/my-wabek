-- ============================================================================
-- 201: Custom dashboards (#40). Several dashboards per account; each holds an
-- ordered list of widgets (validated by lib/reports/core/widgets.ts):
--   [{ "id": "w1", "metric": "revenue", "viz": "line", "w": 6, "h": 2,
--      "title": null, "filters": { "range": "30d", "pipeline_id": null, … } }]
-- visibility: private (creator only) · team (every member with reports access).
-- default_roles: roles that open this dashboard first (owner, admin, agent, viewer).
-- Additive and idempotent.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.report_dashboards (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name           text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  description    text        CHECK (description IS NULL OR char_length(description) <= 300),
  visibility     text        NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'team')),
  default_roles  text[]      NOT NULL DEFAULT ARRAY[]::text[],
  widgets        jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(widgets) = 'array'),
  position       integer     NOT NULL DEFAULT 0,
  created_by     uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT report_dashboards_roles_chk CHECK (default_roles <@ ARRAY['owner', 'admin', 'agent', 'viewer']::text[])
);
CREATE INDEX IF NOT EXISTS idx_report_dashboards_user ON public.report_dashboards (user_id, position);
CREATE INDEX IF NOT EXISTS idx_report_dashboards_created_by ON public.report_dashboards (created_by) WHERE created_by IS NOT NULL;

ALTER TABLE public.report_dashboards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.report_dashboards FROM anon, authenticated;
GRANT ALL ON TABLE public.report_dashboards TO service_role;
