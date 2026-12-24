// Every switch (allow_*) and limit (max_*) a plan has: what the admin's plan
// editor stores, and what an account without any plan does not get.
import { GROWTH_FEATURES, GROWTH_LIMITS } from './growth/plan-fields'
import { SUPPORT_FEATURES, SUPPORT_LIMITS } from './crm-support/plan-fields'
import { NH_PLAN_FEATURES, NH_PLAN_LIMITS } from './number-health/plan-fields'
import { APPT_PLAN_FEATURES, APPT_PLAN_LIMITS } from './appointments/plan-fields'
import { REPORT_PLAN_FEATURES, REPORT_PLAN_LIMITS } from './reports/plan-fields'
import { CH_PLAN_FEATURES, CH_PLAN_LIMITS } from './channels/plan-fields'
import { ONBOARDING_PLAN_FEATURES, ONBOARDING_PLAN_LIMITS } from './onboarding/plan-fields'
import { AI_PLAN_FEATURES, AI_PLAN_LIMITS } from './ai-crm/plan-fields'
import { GOV_PLAN_FEATURES, GOV_PLAN_LIMITS } from './governance/plan-fields'
import { AUTO_PLAN_FEATURES, AUTO_PLAN_LIMITS } from './crm-automation/plan-fields'
import { IB_PLAN_FEATURES, IB_PLAN_LIMITS } from './insights/plan-fields'
import { DELIVERY_PLAN_FEATURES, DELIVERY_PLAN_LIMITS } from './delivery/plan-fields'
import { EXT_PORTAL_PLAN_FEATURES, EXT_PORTAL_PLAN_LIMITS } from './portal/plan-fields'
import { JOURNEY_PLAN_FEATURES, JOURNEY_PLAN_LIMITS } from './journeys/plan-fields'
import { PG_PLAN_FEATURES, PG_PLAN_LIMITS } from './platform-growth/plan-fields'
import { FIELD_PLAN_FEATURES, FIELD_PLAN_LIMITS } from './field-team/plan-fields'
import { VV_PLAN_FEATURES, VV_PLAN_LIMITS } from './voice-video/plan-fields'
import { MIGRATION_PLAN_FEATURES, MIGRATION_PLAN_LIMITS } from './migration/plan-fields'
import { LOGS_PLAN_FEATURES } from './message-logs/plan-fields'

export const PLAN_FEATURES: readonly string[] = [
  'allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label', 'allow_sub_accounts',
  'allow_reseller', 'allow_gift_invites', 'allow_ai', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists',
  'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring',
  ...GROWTH_FEATURES, ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...REPORT_PLAN_FEATURES, ...CH_PLAN_FEATURES,
  ...ONBOARDING_PLAN_FEATURES, ...AI_PLAN_FEATURES, ...GOV_PLAN_FEATURES, ...AUTO_PLAN_FEATURES, ...IB_PLAN_FEATURES, ...DELIVERY_PLAN_FEATURES,
  ...EXT_PORTAL_PLAN_FEATURES, ...JOURNEY_PLAN_FEATURES, ...PG_PLAN_FEATURES, ...FIELD_PLAN_FEATURES, ...VV_PLAN_FEATURES,
  ...MIGRATION_PLAN_FEATURES, ...LOGS_PLAN_FEATURES,
]

export const PLAN_LIMITS: readonly string[] = [
  'max_messages_month', 'max_contacts', 'max_instances', 'max_campaigns', 'max_team_members', 'max_chatbot_flows', 'max_quick_replies',
  'max_segments', 'max_links', 'max_sub_accounts', 'max_ai_replies', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month',
  'max_crm_custom_fields', 'max_crm_saved_views',
  ...GROWTH_LIMITS, ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...REPORT_PLAN_LIMITS, ...CH_PLAN_LIMITS,
  ...ONBOARDING_PLAN_LIMITS, ...AI_PLAN_LIMITS, ...GOV_PLAN_LIMITS, ...AUTO_PLAN_LIMITS, ...IB_PLAN_LIMITS, ...DELIVERY_PLAN_LIMITS,
  ...EXT_PORTAL_PLAN_LIMITS, ...JOURNEY_PLAN_LIMITS, ...PG_PLAN_LIMITS, ...FIELD_PLAN_LIMITS, ...VV_PLAN_LIMITS, ...MIGRATION_PLAN_LIMITS,
]

/**
 * Limits of an account without a plan when the Free plan cannot be found: no
 * paid feature and small amounts, never "everything allowed".
 */
export const BUILTIN_FREE_PLAN: Record<string, unknown> = {
  ...Object.fromEntries(PLAN_FEATURES.map(k => [k, false])),
  ...Object.fromEntries(PLAN_LIMITS.map(k => [k, 0])),
  id: null, name: 'Free', code: 'free', price_monthly: 0, price_yearly: 0, invite_credits: 0, features: [], is_active: true,
  max_messages_month: 500, max_contacts: 100, max_instances: 1, max_campaigns: 2, max_team_members: 1,
  max_chatbot_flows: 1, max_quick_replies: 10, max_segments: 1, max_links: 10, max_pipelines: 1, max_open_deals: 10,
  allow_chatbot: true, allow_automation: true, allow_analytics: true, allow_crm: true,
}

type Checked = { ok: true; values: Record<string, unknown> } | { ok: false; error: string }
const FEATURES = new Set([...PLAN_FEATURES, 'is_active'])
const LIMITS = new Set(PLAN_LIMITS)
const PRICES = new Set(['price_monthly', 'price_yearly'])
const NUMBERS = new Set(['invite_credits', 'sort_order'])
const STRIPE_IDS = new Set(['stripe_price_id_monthly', 'stripe_price_id_yearly'])

/** The plan fields of a request body, checked. Creating and editing store the same ones. */
export function checkPlanInput(body: unknown, mode: 'create' | 'edit'): Checked {
  const raw = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>
  const values: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue
    if (FEATURES.has(k)) {
      if (v === null) continue
      if (typeof v !== 'boolean') return { ok: false, error: `${k} must be true/false` }
    } else if (LIMITS.has(k) || PRICES.has(k) || NUMBERS.has(k)) {
      if (v === null) { if (mode === 'edit') values[k] = null; continue }
      if (typeof v !== 'number' || !Number.isFinite(v)) return { ok: false, error: `${k} must be a number` }
      if (!PRICES.has(k) && !Number.isInteger(v)) return { ok: false, error: `${k} must be a whole number` }
      if (v < (LIMITS.has(k) ? -1 : k === 'sort_order' ? -1000 : 0)) return { ok: false, error: `${k} is too small` }
    } else if (k === 'name') {
      if (typeof v !== 'string' || !v.trim()) return { ok: false, error: 'name is required' }
      values[k] = v.trim().slice(0, 100); continue
    } else if (k === 'description') {
      if (v !== null && typeof v !== 'string') return { ok: false, error: 'description must be text' }
    } else if (k === 'features') {
      if (v !== null && (!Array.isArray(v) || v.some(x => typeof x !== 'string'))) return { ok: false, error: 'features must be a list of texts' }
    } else if (STRIPE_IDS.has(k)) {
      if (v !== null && v !== '' && (typeof v !== 'string' || !/^price_[A-Za-z0-9]+$/.test(v))) return { ok: false, error: `${k} must be a Stripe price id` }
      values[k] = v || null; continue
    } else continue
    values[k] = v
  }
  if (mode === 'create' && !values.name) return { ok: false, error: 'name is required' }
  return { ok: true, values }
}
