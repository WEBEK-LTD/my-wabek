-- 231: CRM — branches and regions (roadmap #98).
--
--  * crm_branches — a shop / office / clinic of the account: name, code,
--    region, address, opening hours, phone, the WhatsApp number it answers
--    on (whatsapp_instances), active flag.
--  * crm_branch_members — team members assigned to a branch, as 'manager'
--    or 'member'. A team member (not the owner, not a team admin) who is
--    assigned to at least one branch only sees the rows of their branches
--    in the lists that support branches (lib/crm-branches/scope.ts).
--  * branch_id on contacts, crm_deals, commerce_orders, crm_orders and
--    appointments (NULL = no branch / head office).
--
-- RLS on, no policies (service role only). Additive and idempotent.

CREATE TABLE IF NOT EXISTS public.crm_branches (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name         text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  code         text        CHECK (code IS NULL OR code ~ '^[A-Za-z0-9_-]{1,20}$'),
  region       text        CHECK (region IS NULL OR char_length(region) <= 80),
  address      jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- { line, city, region, postal_code, country, map_url }
  -- { mon: [{ open: "09:00", close: "17:00" }], …, sun: [] }; times in `timezone`
  hours        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  timezone     text        NOT NULL DEFAULT 'UTC' CHECK (char_length(timezone) BETWEEN 1 AND 64),
  phone        text        CHECK (phone IS NULL OR char_length(phone) <= 40),
  instance_id  uuid        REFERENCES public.whatsapp_instances(id) ON DELETE SET NULL,
  is_active    boolean     NOT NULL DEFAULT true,
  position     integer     NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_branches_user ON public.crm_branches (user_id, position);
CREATE INDEX IF NOT EXISTS idx_crm_branches_instance ON public.crm_branches (instance_id) WHERE instance_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_branches_code ON public.crm_branches (user_id, lower(code)) WHERE code IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.crm_branch_members (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,   -- account owner
  branch_id   uuid        NOT NULL REFERENCES public.crm_branches(id) ON DELETE CASCADE,
  member_id   uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,   -- team member's users.id
  role        text        NOT NULL DEFAULT 'member' CHECK (role IN ('manager', 'member')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (branch_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_crm_branch_members_user ON public.crm_branch_members (user_id);
CREATE INDEX IF NOT EXISTS idx_crm_branch_members_member ON public.crm_branch_members (member_id);

ALTER TABLE public.contacts         ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.crm_branches(id) ON DELETE SET NULL;
ALTER TABLE public.crm_deals        ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.crm_branches(id) ON DELETE SET NULL;
ALTER TABLE public.commerce_orders  ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.crm_branches(id) ON DELETE SET NULL;
ALTER TABLE public.crm_orders       ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.crm_branches(id) ON DELETE SET NULL;
ALTER TABLE public.appointments     ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.crm_branches(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_contacts_branch        ON public.contacts (branch_id) WHERE branch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_deals_branch       ON public.crm_deals (branch_id) WHERE branch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_commerce_orders_branch ON public.commerce_orders (branch_id) WHERE branch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_orders_branch      ON public.crm_orders (branch_id) WHERE branch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_appointments_branch    ON public.appointments (branch_id) WHERE branch_id IS NOT NULL;

-- Rows without a branch that came in on a branch's WhatsApp number get that
-- branch: contacts (their inbox conversation's number), commerce and COD
-- orders (instance_id). Never overwrites a branch set by hand. Returns rows changed.
CREATE OR REPLACE FUNCTION public.branches_autotag(p_user uuid)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE n integer := 0; k integer;
BEGIN
  UPDATE contacts c SET branch_id = x.branch_id
    FROM (SELECT DISTINCT ON (ca.contact_id) ca.contact_id, b.id AS branch_id
            FROM conversation_assignments ca
            JOIN crm_branches b ON b.instance_id = ca.instance_id AND b.user_id = p_user AND b.is_active
           WHERE ca.owner_id = p_user AND ca.contact_id IS NOT NULL
           ORDER BY ca.contact_id, ca.last_message_at DESC NULLS LAST) x
   WHERE c.id = x.contact_id AND c.user_id = p_user AND c.branch_id IS NULL;
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  UPDATE commerce_orders o SET branch_id = b.id
    FROM crm_branches b
   WHERE o.user_id = p_user AND o.branch_id IS NULL AND b.user_id = p_user AND b.is_active AND b.instance_id = o.instance_id;
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  UPDATE crm_orders o SET branch_id = b.id
    FROM crm_branches b
   WHERE o.user_id = p_user AND o.branch_id IS NULL AND b.user_id = p_user AND b.is_active AND b.instance_id = o.instance_id;
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.branches_autotag(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.branches_autotag(uuid) TO service_role;

ALTER TABLE public.crm_branches       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_branch_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.crm_branches, public.crm_branch_members FROM anon, authenticated;
GRANT ALL ON TABLE public.crm_branches, public.crm_branch_members TO service_role;
