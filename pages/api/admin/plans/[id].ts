import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import { pick } from '@/lib/security'
import { logAction, getClientIp } from '@/lib/middleware'
import { GROWTH_FEATURES, GROWTH_LIMITS, GROWTH_PLAN_FIELDS } from '@/lib/growth/plan-fields'
import { SUPPORT_FEATURES, SUPPORT_LIMITS, SUPPORT_PLAN_FIELDS } from '@/lib/crm-support/plan-fields'
import { NH_PLAN_FEATURES, NH_PLAN_LIMITS, NH_PLAN_FIELDS } from '@/lib/number-health/plan-fields'
import { APPT_PLAN_FEATURES, APPT_PLAN_LIMITS, APPT_PLAN_FIELDS } from '@/lib/appointments/plan-fields'
import { REPORT_PLAN_FEATURES, REPORT_PLAN_LIMITS, REPORT_PLAN_FIELDS } from '@/lib/reports/plan-fields'
import { CH_PLAN_FEATURES, CH_PLAN_LIMITS, CH_PLAN_FIELDS } from '@/lib/channels/plan-fields'
import { ONBOARDING_PLAN_FEATURES, ONBOARDING_PLAN_LIMITS, ONBOARDING_PLAN_FIELDS } from '@/lib/onboarding/plan-fields'
import { AI_PLAN_FEATURES, AI_PLAN_LIMITS, AI_PLAN_FIELDS } from '@/lib/ai-crm/plan-fields'
import { GOV_PLAN_FEATURES, GOV_PLAN_LIMITS, GOV_PLAN_FIELDS } from '@/lib/governance/plan-fields'
import { AUTO_PLAN_FEATURES, AUTO_PLAN_LIMITS, AUTO_PLAN_FIELDS } from '@/lib/crm-automation/plan-fields'
import { IB_PLAN_FEATURES, IB_PLAN_LIMITS, IB_PLAN_FIELDS } from '@/lib/insights/plan-fields'
import { DELIVERY_PLAN_FEATURES, DELIVERY_PLAN_LIMITS, DELIVERY_PLAN_FIELDS } from '@/lib/delivery/plan-fields'
import { EXT_PORTAL_PLAN_FEATURES, EXT_PORTAL_PLAN_LIMITS, EXT_PORTAL_PLAN_FIELDS } from '@/lib/portal/plan-fields'
import { JOURNEY_PLAN_FEATURES, JOURNEY_PLAN_LIMITS, JOURNEY_PLAN_FIELDS } from '@/lib/journeys/plan-fields'
import { PG_PLAN_FEATURES, PG_PLAN_LIMITS, PG_PLAN_FIELDS } from '@/lib/platform-growth/plan-fields'
import { FIELD_PLAN_FEATURES, FIELD_PLAN_LIMITS, FIELD_PLAN_FIELDS } from '@/lib/field-team/plan-fields'
import { VV_PLAN_FEATURES, VV_PLAN_LIMITS, VV_PLAN_FIELDS } from '@/lib/voice-video/plan-fields'
import { BRAND_APP_PLAN_FEATURES, BRAND_APP_PLAN_LIMITS, BRAND_APP_PLAN_FIELDS } from '@/lib/brand-apps/plan-fields'
import { MIGRATION_PLAN_FEATURES, MIGRATION_PLAN_LIMITS, MIGRATION_PLAN_FIELDS } from '@/lib/migration/plan-fields'

// Columns an admin may edit through this endpoint.
export const PLAN_EDITABLE_FIELDS = [
  'name', 'description', 'price_monthly', 'price_yearly',
  'max_messages_month', 'max_contacts', 'max_instances', 'max_campaigns',
  'max_team_members', 'max_chatbot_flows', 'max_quick_replies', 'max_segments',
  'max_links', 'max_sub_accounts', 'max_ai_replies',
  'allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics',
  'allow_white_label', 'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai',
  'invite_credits', 'features', 'is_active', 'sort_order',
  'stripe_price_id_monthly', 'stripe_price_id_yearly',
  'max_pipelines', 'max_open_deals', 'allow_crm', 'allow_crm_api', // CRM (migration 100)
  'allow_commerce', 'allow_price_lists', 'max_products', 'max_orders_month',
  ...GROWTH_PLAN_FIELDS,
  'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', 'max_crm_custom_fields', 'max_crm_saved_views', // CRM (migration 110)
  ...SUPPORT_PLAN_FIELDS, // CRM support & documents (migration 166)
  ...NH_PLAN_FIELDS, // Number health & send quality (migration 130)
  ...APPT_PLAN_FIELDS, // CRM scheduling (migration 170)
  ...REPORT_PLAN_FIELDS, // CRM reports (migration 203)
  ...CH_PLAN_FIELDS, // CRM channels wave (migration 259)
  ...ONBOARDING_PLAN_FIELDS, // Onboarding, lead capture, chat widget, WhatsApp Flows (migration 213)
  ...AI_PLAN_FIELDS, // CRM AI (migration 220)
  ...GOV_PLAN_FIELDS, // Governance & security (migration 241)
  ...AUTO_PLAN_FIELDS, // CRM automation (migration 190)
  ...IB_PLAN_FIELDS, // CRM insights & B2B (migration 239)
  ...DELIVERY_PLAN_FIELDS, // Own delivery (migration 260)
  ...EXT_PORTAL_PLAN_FIELDS, // Chrome extension + customer portal (migration 270)
  ...JOURNEY_PLAN_FIELDS, // CRM journeys, sandbox, landing pages (migration 282)
  ...PG_PLAN_FIELDS, // Platform growth (migration 295)
  ...FIELD_PLAN_FIELDS, // Field team (migration 305)
  ...VV_PLAN_FIELDS, // CRM voice & video (migration 310)
  ...BRAND_APP_PLAN_FIELDS, ...MIGRATION_PLAN_FIELDS, // branded app (320), migration service (321)
] as const

const NUMERIC = new Set(['price_monthly', 'price_yearly', 'max_messages_month', 'max_contacts', 'max_instances', 'max_campaigns',
  'max_team_members', 'max_chatbot_flows', 'max_quick_replies', 'max_segments', 'max_links', 'max_sub_accounts',
  'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month', ...GROWTH_LIMITS, 'max_crm_custom_fields', 'max_crm_saved_views', ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...REPORT_PLAN_LIMITS])
const BOOLEAN = new Set(['allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists', ...GROWTH_FEATURES, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...REPORT_PLAN_FEATURES])
  'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month', ...GROWTH_LIMITS, 'max_crm_custom_fields', 'max_crm_saved_views', ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...CH_PLAN_LIMITS])
const BOOLEAN = new Set(['allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists', ...GROWTH_FEATURES, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...CH_PLAN_FEATURES])
  'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month', ...GROWTH_LIMITS, 'max_crm_custom_fields', 'max_crm_saved_views', ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...ONBOARDING_PLAN_LIMITS])
const BOOLEAN = new Set(['allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists', ...GROWTH_FEATURES, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...ONBOARDING_PLAN_FEATURES])
  'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month', ...GROWTH_LIMITS, 'max_crm_custom_fields', 'max_crm_saved_views', ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...AI_PLAN_LIMITS])
const BOOLEAN = new Set(['allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists', ...GROWTH_FEATURES, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...AI_PLAN_FEATURES])
  'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month', ...GROWTH_LIMITS, 'max_crm_custom_fields', 'max_crm_saved_views', ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...GOV_PLAN_LIMITS])
const BOOLEAN = new Set(['allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists', ...GROWTH_FEATURES, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...GOV_PLAN_FEATURES])
  'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month', ...GROWTH_LIMITS, 'max_crm_custom_fields', 'max_crm_saved_views', ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...AUTO_PLAN_LIMITS])
const BOOLEAN = new Set(['allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists', ...GROWTH_FEATURES, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...AUTO_PLAN_FEATURES])
  'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month', ...GROWTH_LIMITS, 'max_crm_custom_fields', 'max_crm_saved_views', ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...IB_PLAN_LIMITS])
const BOOLEAN = new Set(['allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists', ...GROWTH_FEATURES, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...IB_PLAN_FEATURES])
  'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month', ...GROWTH_LIMITS, 'max_crm_custom_fields', 'max_crm_saved_views', ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...DELIVERY_PLAN_LIMITS])
const BOOLEAN = new Set(['allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists', ...GROWTH_FEATURES, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...DELIVERY_PLAN_FEATURES])
  'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month', ...GROWTH_LIMITS, 'max_crm_custom_fields', 'max_crm_saved_views', ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...EXT_PORTAL_PLAN_LIMITS])
const BOOLEAN = new Set(['allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists', ...GROWTH_FEATURES, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...EXT_PORTAL_PLAN_FEATURES])
  'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month', ...GROWTH_LIMITS, 'max_crm_custom_fields', 'max_crm_saved_views', ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...JOURNEY_PLAN_LIMITS])
const BOOLEAN = new Set(['allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists', ...GROWTH_FEATURES, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...JOURNEY_PLAN_FEATURES])
  'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month', ...GROWTH_LIMITS, 'max_crm_custom_fields', 'max_crm_saved_views', ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...PG_PLAN_LIMITS])
const BOOLEAN = new Set(['allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists', ...GROWTH_FEATURES, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...PG_PLAN_FEATURES])
  'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month', ...GROWTH_LIMITS, 'max_crm_custom_fields', 'max_crm_saved_views', ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...FIELD_PLAN_LIMITS])
const BOOLEAN = new Set(['allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists', ...GROWTH_FEATURES, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...FIELD_PLAN_FEATURES])
  'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month', ...GROWTH_LIMITS, 'max_crm_custom_fields', 'max_crm_saved_views', ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...VV_PLAN_LIMITS])
const BOOLEAN = new Set(['allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists', ...GROWTH_FEATURES, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...VV_PLAN_FEATURES])
  'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals', 'max_products', 'max_orders_month', ...GROWTH_LIMITS, 'max_crm_custom_fields', 'max_crm_saved_views', ...SUPPORT_LIMITS, ...NH_PLAN_LIMITS, ...APPT_PLAN_LIMITS, ...BRAND_APP_PLAN_LIMITS, ...MIGRATION_PLAN_LIMITS])
const BOOLEAN = new Set(['allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api', 'allow_commerce', 'allow_price_lists', ...GROWTH_FEATURES, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_FEATURES, ...NH_PLAN_FEATURES, ...APPT_PLAN_FEATURES, ...BRAND_APP_PLAN_FEATURES, ...MIGRATION_PLAN_FEATURES])

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()
  const id = String(req.query.id || '')

  if (req.method === 'PUT') {
    const update = pick<Record<string, unknown>>(req.body, PLAN_EDITABLE_FIELDS)
    for (const [k, v] of Object.entries(update)) {
      if (NUMERIC.has(k) && v !== null && (typeof v !== 'number' || !Number.isFinite(v))) {
        return res.status(400).json({ error: `${k} must be a number` })
      }
      if (BOOLEAN.has(k) && v === null) { delete update[k]; continue }
      if (BOOLEAN.has(k) && typeof v !== 'boolean') return res.status(400).json({ error: `${k} must be true/false` })
      if ((k === 'stripe_price_id_monthly' || k === 'stripe_price_id_yearly') && v !== null && v !== '' &&
          (typeof v !== 'string' || !/^price_[A-Za-z0-9]+$/.test(v))) {
        return res.status(400).json({ error: `${k} must be a Stripe price id` })
      }
      if (k === 'stripe_price_id_monthly' || k === 'stripe_price_id_yearly') update[k] = v || null
    }
    if (typeof update.name === 'string' && !update.name.trim()) return res.status(400).json({ error: 'name is required' })

    const { data, error } = await db.from('plans').update({ ...update, updated_at: new Date().toISOString() }).eq('id', id).select().single()
    if (error) {
      console.error('[admin plans] update failed:', error.message)
      return res.status(500).json({ error: 'Failed to update plan' })
    }
    await logAction({ userId: admin.userId, action: 'admin_plan_update', resource: 'plan', resourceId: id, details: { fields: Object.keys(update) }, ipAddress: getClientIp(req) })
    return res.status(200).json({ plan: data })
  }

  if (req.method === 'DELETE') {
    const { error } = await db.from('plans').update({ is_active: false }).eq('id', id)
    if (error) {
      console.error('[admin plans] deactivate failed:', error.message)
      return res.status(500).json({ error: 'Failed to deactivate plan' })
    }
    await logAction({ userId: admin.userId, action: 'admin_plan_deactivate', resource: 'plan', resourceId: id, ipAddress: getClientIp(req) })
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
