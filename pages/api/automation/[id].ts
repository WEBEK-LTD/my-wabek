import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess } from '@/lib/auth'
import { checkPlanFeature } from '@/lib/middleware'
import { automationFlowSchema, normalizeAutomationTrigger } from '@/lib/automation-engine'
import { isUuid } from '@/lib/crm/logic'

// Same validation as POST, but every field optional (and no defaults, so a
// partial update such as `{ is_active }` doesn't reset other columns).
const updateSchema = automationFlowSchema.extend({
  nodes: automationFlowSchema.shape.nodes.removeDefault(),
  is_active: automationFlowSchema.shape.is_active.removeDefault(),
}).partial()

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'automation')
  if (!user) return
  const db = supabaseAdmin()
  const id = typeof req.query.id === 'string' ? req.query.id : ''

  if (!isUuid(id)) return res.status(404).json({ error: 'Flow not found' })
  const { data: flow, error: loadError } = await db.from('automation_flows').select('*').eq('id', id).eq('user_id', user.userId).maybeSingle()
  if (loadError) {
    console.error('[automation] lookup error:', loadError.message)
    return res.status(500).json({ error: 'Could not load the flow' })
  }
  if (!flow) return res.status(404).json({ error: 'Flow not found' })

  if (req.method === 'GET') return res.status(200).json({ flow })

  if (req.method === 'PUT') {
    const parsed = updateSchema.safeParse(req.body || {})
    if (!parsed.success) return res.status(400).json({ error: 'Invalid data', details: parsed.error.errors })
    const body = parsed.data

    // Keywords only belong to keyword flows (cleared for any other trigger).
    if (body.trigger_type !== undefined || body.trigger_value !== undefined) {
      const trig = normalizeAutomationTrigger(body.trigger_type ?? String(flow.trigger_type || ''), body.trigger_value !== undefined ? body.trigger_value : flow.trigger_value)
      if (trig && 'error' in trig) return res.status(400).json({ error: trig.error, code: 'keywords_required' })
      if (trig) body.trigger_value = trig.trigger_value
    }

    if (body.is_active) {
      const allowed = await checkPlanFeature(user.userId, 'allow_automation')
      if (!allowed) {
        return res.status(403).json({
          error: 'Upgrade required',
          code: 'plan_feature',
          feature: 'allow_automation',
          detail: 'Automation Flows are available on Starter, Pro, and Business plans. Please upgrade to activate automation flows.',
          upgrade_required: true,
        })
      }
    }

    // A flow without a number answers on all numbers. After its number was deleted that must be chosen, not happen.
    const numberDeleted = !flow.instance_id && !!flow.former_instance_id
    if (numberDeleted && body.is_active && body.instance_id === undefined) {
      return res.status(409).json({ error: 'The WhatsApp number of this flow was deleted. Choose a number first.', code: 'number_removed' })
    }
    if (body.instance_id) {
      const { data: inst } = await db.from('whatsapp_instances').select('id')
        .eq('id', body.instance_id).eq('user_id', user.userId).maybeSingle()
      if (!inst) return res.status(400).json({ error: 'Instance not found' })
    }

    const { data, error } = await db.from('automation_flows')
      .update({ ...body, ...(numberDeleted && body.instance_id !== undefined ? { former_instance_id: null } : {}), updated_at: new Date().toISOString() })
      .eq('id', id).eq('user_id', user.userId).select().single()
    if (error) {
      console.error('[automation] update error:', error.message)
      return res.status(500).json({ error: 'Failed to update flow' })
    }
    return res.status(200).json({ flow: data })
  }

  if (req.method === 'DELETE') {
    const { error } = await db.from('automation_flows').delete().eq('id', id).eq('user_id', user.userId)
    if (error) {
      console.error('[automation] delete error:', error.message)
      return res.status(500).json({ error: 'Failed to delete flow' })
    }
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
