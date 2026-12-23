// CRM shared types — used by the server lib (lib/crm/deals.ts), the API
// routes and the dashboard. No server-only imports here.
//
// Tables: migration 100_crm_core.sql (crm_pipelines, crm_stages, crm_deals,
// crm_deal_activities). Every row is owned by the account owner (user_id).

export const DEAL_STATUSES = ['open', 'won', 'lost'] as const
export type DealStatus = (typeof DEAL_STATUSES)[number]

/** Where a deal came from. Free text in the DB (≤ 40 chars); these are the ones the app sets. */
export const DEAL_SOURCES = ['manual', 'inbox', 'api', 'import', 'campaign', 'website', 'referral', 'other'] as const
export type DealSource = (typeof DEAL_SOURCES)[number]

export interface CrmStage {
  id: string
  user_id: string
  pipeline_id: string
  name: string
  position: number
  /** #RRGGBB */
  color: string
  /** Win probability 0–100 for deals in this stage (a deal may override it). */
  probability: number
  created_at: string
  updated_at: string
}

export interface CrmPipeline {
  id: string
  user_id: string
  name: string
  /** ISO 4217 code used for new deals in this pipeline. */
  currency: string
  is_default: boolean
  position: number
  created_at: string
  updated_at: string
  /** Ordered by position (when loaded with stages). */
  stages?: CrmStage[]
}

export interface CrmPersonRef { id: string; name: string | null; email?: string | null }
export interface CrmContactRef { id: string; name: string | null; phone: string | null; email?: string | null }

export interface CrmDeal {
  id: string
  user_id: string
  pipeline_id: string
  stage_id: string
  title: string
  /** Numeric amount (major units, 2 decimals). */
  value: number
  currency: string
  /** null = the stage's probability applies. */
  probability: number | null
  /** YYYY-MM-DD */
  expected_close_date: string | null
  /** users.id of the owner or team member who works the deal. */
  owner_member_id: string | null
  contact_id: string | null
  /** conversation_assignments.id (inbox conversation). */
  conversation_id: string | null
  status: DealStatus
  lost_reason: string | null
  source: string
  notes: string | null
  position: number
  created_by: string | null
  stage_changed_at: string
  closed_at: string | null
  /** Setup-guide sample deal (migration 210). */
  is_sample?: boolean
  created_at: string
  updated_at: string
  // Joined for display (list / detail endpoints)
  contact?: CrmContactRef | null
  owner_member?: CrmPersonRef | null
}

export const DEAL_ACTIVITY_TYPES = [
  'created', 'stage_changed', 'value_changed', 'status_changed', 'owner_changed', 'updated', 'note',
] as const
export type DealActivityType = (typeof DEAL_ACTIVITY_TYPES)[number]

export interface CrmDealActivity {
  id: string
  user_id: string
  deal_id: string
  actor_id: string | null
  type: DealActivityType | string
  /**
   * stage_changed: { from, to, from_name, to_name } · value_changed: { from, to, currency }
   * status_changed: { from, to, lost_reason? } · owner_changed: { from, to }
   * updated: { fields: string[] } · created: { stage_id, value, currency, source }
   */
  data: Record<string, unknown>
  body: string | null
  created_at: string
  actor?: CrmPersonRef | null
}

/** Plan limits for the CRM (lib/crm/plan.ts). -1 = unlimited. */
export interface CrmLimits {
  allowCrm: boolean
  allowApi: boolean
  maxPipelines: number
  maxOpenDeals: number
}

export interface CrmUsage { pipelines: number; openDeals: number }

/** Outgoing webhook events (lib/outgoing-webhooks.ts WEBHOOK_EVENTS). */
export const DEAL_WEBHOOK_EVENTS = ['deal.created', 'deal.stage_changed', 'deal.won', 'deal.lost'] as const
export type DealWebhookEvent = (typeof DEAL_WEBHOOK_EVENTS)[number]

/** Stage colour palette offered in the UI (any #RRGGBB is accepted by the API). */
export const STAGE_COLORS = [
  '#64748B', '#0EA5E9', '#14B8A6', '#22C55E', '#84CC16', '#EAB308',
  '#F97316', '#EF4444', '#EC4899', '#8B5CF6', '#6366F1', '#0F766E',
] as const

export const MAX_STAGES_PER_PIPELINE = 20

/** Error codes returned by the CRM API ({ error, code }). */
export type CrmErrorCode =
  | 'crm_disabled' | 'crm_api_disabled' | 'plan_limit_pipelines' | 'plan_limit_open_deals'
  | 'not_found' | 'invalid' | 'stage_limit' | 'last_stage' | 'hidden_deals' | 'conflict' | 'unavailable'
