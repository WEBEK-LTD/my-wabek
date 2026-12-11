import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getOnboardingPlan } from '@/lib/onboarding/plan'
import { countFlows, instanceOut, isCloudInstance, listInstances, loadCustomDefs } from '@/lib/wa-flows/server'
import { sendFlowError } from '@/lib/wa-flows/api'

/**
 * GET /api/wa-flows/overview — what the dashboard needs before showing the
 * builder: plan (allowed / limit / used), numbers (Cloud API or not) and the
 * account data a flow can use (services, pipelines, custom fields, products).
 * Answers 200 with allowed=false instead of 403 so the page can show the
 * upgrade screen.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'lead_capture')
  if (!user) return
  const ownerId = user.userId
  let plan
  try { plan = await getOnboardingPlan(ownerId) } catch {
    return res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' })
  }
  const limit = plan.limits.max_wa_flows
  if (!plan.features.allow_wa_flows) return res.status(200).json({ allowed: false, limit, used: 0 })
  const db = supabaseAdmin()
  try {
    const [used, instances, customFields] = await Promise.all([countFlows(db, ownerId), listInstances(db, ownerId), loadCustomDefs(db, ownerId)])
    const { planAccess, loadServices } = await import('@/lib/appointments/server')
    const access = await planAccess(ownerId).catch(() => null)
    const services = access?.appointments ? await loadServices(db, ownerId, { activeOnly: true }).catch(() => []) : []
    let pipelines: { id: string; name: string; currency: string; is_default: boolean; stages: { id: string; name: string }[] }[] = []
    let crm = false
    try {
      const { assertCrmEnabled, listPipelines } = await import('@/lib/crm/deals')
      await assertCrmEnabled(ownerId)
      crm = true
      pipelines = (await listPipelines(ownerId, { seed: true })).map(p => ({
        id: p.id, name: p.name, currency: p.currency, is_default: p.is_default,
        stages: (p.stages || []).map(s => ({ id: s.id, name: s.name })),
      }))
    } catch { /* CRM not on the plan / not migrated: quote flows still collect answers */ }
    const { data: products } = await db.from('commerce_products').select('id, name, price, currency').eq('user_id', ownerId).eq('is_active', true).order('name').limit(200)
    return res.status(200).json({
      allowed: true, limit, used,
      instances: instances.map(instanceOut),
      has_cloud: instances.some(isCloudInstance),
      appointments: !!access?.appointments,
      crm,
      services: services.map(s => ({ id: s.id, name: s.name, duration_min: s.duration_min, is_public: s.is_public })),
      pipelines,
      custom_fields: customFields.filter(f => f.type !== 'file'),
      products: (products || []).map(p => ({ id: p.id, name: p.name, price: Number(p.price) || 0, currency: p.currency })),
    })
  } catch (e) {
    return sendFlowError(res, e)
  }
}
