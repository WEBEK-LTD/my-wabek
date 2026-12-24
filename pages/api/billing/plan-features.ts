import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { clampSubLimit, getFreePlan, managedByOwner, ownerSubAccountCaps, SUB_ACCOUNT_DENIED_FEATURES } from '@/lib/middleware'
import { LIVE_SUB_STATUSES } from '@/lib/stripe'
import { growthPlanFrom } from '@/lib/growth/plan'
import { crmPlanFeatures } from '@/lib/crm/contacts-plan'
import { REPORT_NO_PLAN, REPORT_PLAN_FIELDS } from '@/lib/reports/plan-fields'
import { chPlanFrom } from '@/lib/channels/plan'
import { onboardingPlanFrom } from '@/lib/onboarding/plan'
import { automationPlanFrom } from '@/lib/crm-automation/plan-fields'
import { ibPlanFrom } from '@/lib/insights/plan'
import { journeyPlanFeatures } from '@/lib/journeys/plan'
import { FIELD_PLAN_FIELDS } from '@/lib/field-team/plan-fields'
import { resolvePlanLimits } from '@/lib/plan-limits'

type DB = ReturnType<typeof supabaseAdmin>
type Features = Record<string, unknown>

// No plan / expired plan while there is no Free plan row at all.
const NO_PLAN_FEATURES: Features = {
  allow_api_access: false,
  allow_chatbot: true,
  allow_automation: true,
  allow_analytics: true,
  allow_white_label: false,
  allow_sub_accounts: false,
  allow_reseller: false,
  allow_gift_invites: false,
  max_messages_month: 500,
  max_contacts: 100,
  max_instances: 1,
  max_campaigns: 3,
  max_team_members: 1,
  max_chatbot_flows: 2,
  max_ai_replies: 0,
  // CRM (lib/crm/plan.ts): Free-plan values
  allow_crm: true,
  allow_crm_api: false,
  max_pipelines: 1,
  max_open_deals: 10,
  allow_commerce: false,
  allow_price_lists: false,
  ...growthPlanFrom(null).features,
  allow_crm_customers: false,
  allow_crm_dedupe: false,
  allow_lead_scoring: false,
  max_crm_custom_fields: 0,
  max_crm_saved_views: 0,
  // CRM scheduling (migration 170)
  allow_appointments: false,
  allow_queue: false,
  allow_events: false,
  // CRM reports (migration 203)
  ...REPORT_NO_PLAN,
  // CRM channels wave (migration 259)
  ...chPlanFrom({}).features,
  ...chPlanFrom({}).limits,
  // Onboarding / lead capture / chat widget / WhatsApp Flows (migration 213)
  ...onboardingPlanFrom(null).features,
  ...onboardingPlanFrom(null).limits,
  // CRM automation (migration 190): off without a plan
  ...automationPlanFrom(null),
  // CRM insights & B2B (migration 239)
  ...ibPlanFrom(null).features,
  ...ibPlanFrom(null).limits,
  // Own delivery (migration 260)
  allow_delivery: false,
  max_couriers: 0,
  // Chrome extension + customer portal (migration 270)
  allow_chrome_extension: false,
  allow_customer_portal: false,
  max_extension_devices: 0,
  // CRM journeys / sandbox / landing pages (migration 282)
  ...journeyPlanFeatures(null),
  // Field team (migration 305)
  ...Object.fromEntries(FIELD_PLAN_FIELDS.map(k => [k, k.startsWith('allow_') ? false : 0])),
  // CRM voice & video (migration 310)
  allow_voice_bot: false,
  allow_ai_videos: false,
  // Migration service (migration 321)
  allow_migration_service: false,
  // Message logs (migration 377): the account's own sends
  allow_message_logs: true,
}

function planFeatures(row: Record<string, any>): Features {
  const plan = resolvePlanLimits(row) // limits as they are enforced: -1 = unlimited, 0 = none
  return {
    // Every other allow_* / max_* column as stored (newer features, e.g. CRM); the explicit defaults below win.
    ...Object.fromEntries(Object.entries(plan).filter(([k]) => k.startsWith('allow_') || k.startsWith('max_'))),
    allow_api_access: plan.allow_api_access ?? false,
    allow_chatbot: plan.allow_chatbot ?? true,
    allow_automation: plan.allow_automation ?? true,
    allow_analytics: plan.allow_analytics ?? true,
    allow_white_label: plan.allow_white_label ?? false,
    allow_sub_accounts: plan.allow_sub_accounts ?? false,
    allow_reseller: plan.allow_reseller ?? false,
    allow_gift_invites: plan.allow_gift_invites ?? false,
    max_messages_month: plan.max_messages_month,
    max_contacts: plan.max_contacts,
    max_instances: plan.max_instances,
    max_campaigns: plan.max_campaigns,
    max_team_members: plan.max_team_members ?? 1,
    max_chatbot_flows: plan.max_chatbot_flows ?? 2,
    max_segments: plan.max_segments ?? 5,
    max_links: plan.max_links ?? 10,
    max_sub_accounts: plan.max_sub_accounts ?? 0,
    invite_credits: plan.invite_credits ?? 0,
    max_ai_replies: plan.max_ai_replies ?? 0,
    // CRM (lib/crm/plan.ts; Starter values until migration 100 has run)
    allow_crm: plan.allow_crm ?? true,
    allow_crm_api: plan.allow_crm_api ?? false,
    max_pipelines: plan.max_pipelines ?? 2,
    max_open_deals: plan.max_open_deals ?? 250,
    // CRM growth flags (migration 186): explicit true only.
    ...growthPlanFrom(plan).features,
    ...growthPlanFrom(plan).limits,
    ...crmPlanFeatures(plan),
    // CRM scheduling (migration 170); unknown before it is applied → locked
    allow_appointments: plan.allow_appointments ?? false,
    allow_booking_deposits: plan.allow_booking_deposits ?? false,
    allow_queue: plan.allow_queue ?? false,
    allow_events: plan.allow_events ?? false,
    allow_google_calendar_sync: plan.allow_google_calendar_sync ?? false,
    max_booking_staff: plan.max_booking_staff ?? 0,
    max_queue_lines: plan.max_queue_lines ?? 0,
    max_events_month: plan.max_events_month ?? 0,
    // CRM reports (migration 203); unknown before it is applied → locked
    ...Object.fromEntries(REPORT_PLAN_FIELDS.map(k => [k, plan[k] ?? REPORT_NO_PLAN[k]])),
    // Onboarding / lead capture / chat widget / WhatsApp Flows (migration 213): explicit true only
    ...onboardingPlanFrom(plan).features,
    ...onboardingPlanFrom(plan).limits,
    // CRM automation (migration 190); unknown before it is applied → locked
    ...automationPlanFrom(plan),
    // CRM insights & B2B (migration 239): explicit true only; unknown before it is applied → locked
    ...ibPlanFrom(plan).features,
    ...ibPlanFrom(plan).limits,
    // Own delivery (migration 260): explicit true only
    allow_delivery: plan.allow_delivery === true,
    max_couriers: plan.max_couriers ?? 0,
    // Chrome extension + customer portal (migration 270); unknown before it is applied → locked
    allow_chrome_extension: plan.allow_chrome_extension ?? false,
    allow_customer_portal: plan.allow_customer_portal ?? false,
    max_extension_devices: plan.max_extension_devices ?? 0,
    // CRM journeys / sandbox / landing pages (migration 282); unknown before it → locked
    ...journeyPlanFeatures(plan),
    // Field team (migration 305); unknown before it is applied → locked
    ...Object.fromEntries(FIELD_PLAN_FIELDS.map(k => [k, plan[k] ?? (k.startsWith('allow_') ? false : 0)])),
    // CRM voice & video (migration 310): explicit true only
    allow_voice_bot: plan.allow_voice_bot === true,
    allow_ai_videos: plan.allow_ai_videos === true,
    // Message logs (migration 377); shown before the column exists (lib/message-logs/server.ts)
    allow_message_logs: plan.allow_message_logs ?? true,
  }
}

/** Without a (valid) plan the Free plan applies, exactly as the server enforces it. AI replies need a plan. */
async function withoutPlan(db: DB): Promise<Features> {
  const free = await getFreePlan(db)
  return free ? { ...planFeatures(free), max_ai_replies: 0 } : { ...NO_PLAN_FEATURES }
}

async function accountFeatures(db: DB, userId: string): Promise<{ plan: Record<string, unknown> | null; features: Features }> {
  const { data: userRecord, error: userErr } = await db.from('users')
    .select('plan_id, plan_expires_at, trial_ends_at')
    .eq('id', userId).maybeSingle()
  if (userErr) throw userErr

  // Live subscription (active / trialing / past_due) first, then users.plan_id.
  const { data: subs, error: subErr } = await db.from('subscriptions')
    .select('plan_id, status, current_period_end, stripe_subscription_id')
    .eq('user_id', userId)
    .in('status', [...LIVE_SUB_STATUSES])
    .order('created_at', { ascending: false })
    .limit(1)
  if (subErr) throw subErr
  const sub = subs?.[0] || null

  const activePlanId = sub?.plan_id || userRecord?.plan_id
  if (!activePlanId) return { plan: null, features: await withoutPlan(db) }

  // Expired → the no-plan feature set (never "everything allowed").
  // A past_due Stripe subscription keeps its plan during the grace period
  // (users.plan_expires_at decides, like the expiry cron).
  // A plan the admin gave without an end date has none, whatever its row says.
  const openEnded = !!sub && !sub.stripe_subscription_id && !userRecord?.plan_expires_at && userRecord?.plan_id === sub.plan_id
  const expiry = userRecord?.plan_expires_at || (openEnded || sub?.status === 'past_due' ? null : sub?.current_period_end)
  if (expiry && new Date(expiry) < new Date()) {
    return { plan: null, features: { ...await withoutPlan(db), expired: true } }
  }

  const { data: plan, error: planErr } = await db.from('plans').select('*').eq('id', activePlanId).maybeSingle()
  if (planErr) throw planErr
  if (!plan) return { plan: null, features: await withoutPlan(db) }

  return {
    plan: { id: plan.id, name: plan.name, price_monthly: plan.price_monthly },
    features: planFeatures(plan),
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return

  const db = supabaseAdmin()

  try {
    // Sub-account (client account created by an owner): the owner's plan
    // features, the limits the owner set, never sub-accounts / reselling /
    // white-label / gift invites of its own.
    const link = await managedByOwner(user.userId)
    if (link) {
      const owner = await accountFeatures(db, link.ownerId)
      const features: Features = { ...owner.features }
      for (const f of SUB_ACCOUNT_DENIED_FEATURES) features[f] = false
      features.max_sub_accounts = 0
      // Same clamp as enforcement (checkPlanLimit): never above the owner's plan.
      const caps = await ownerSubAccountCaps(link.ownerId).catch(() => null)
      const cap = (v: number, c?: number) => (caps && c !== undefined ? clampSubLimit(v, c) : v)
      features.max_messages_month = cap(link.limits.messages, caps?.messages)
      features.max_contacts = cap(link.limits.contacts, caps?.contacts)
      features.max_instances = cap(link.limits.instances, caps?.instances)
      features.max_campaigns = cap(link.limits.campaigns, caps?.campaigns)
      return res.status(200).json({ plan: owner.plan, features, sub_account: true })
    }

    const { plan, features } = await accountFeatures(db, user.userId)
    return res.status(200).json({ plan, features })
  } catch (e) {
    // Never "locked" because of an unanswered query: the server checks every action itself.
    console.error('[plan-features] lookup failed:', (e as Error)?.message || e)
    return res.status(500).json({ error: 'Could not load your plan', code: 'load_failed' })
  }
}
