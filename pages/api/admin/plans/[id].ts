import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import { logAction, getClientIp } from '@/lib/middleware'
import { checkPlanInput } from '@/lib/plan-fields'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()
  const id = String(req.query.id || '')

  if (req.method === 'PUT') {
    const input = checkPlanInput(req.body, 'edit')
    if (!input.ok) return res.status(400).json({ error: input.error })
    const update = input.values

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
