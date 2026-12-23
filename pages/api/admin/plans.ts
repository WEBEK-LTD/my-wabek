import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import { v4 as uuidv4 } from 'uuid'
import { logAction, getClientIp } from '@/lib/middleware'
import { checkPlanInput } from '@/lib/plan-fields'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = supabaseAdmin()

  // Admin-only. The public, active-only catalogue is GET /api/plans.
  const admin = await requireAdmin(req, res)
  if (!admin) return

  if (req.method === 'GET') {
    // Every plan, including inactive ones (each row carries is_active).
    const { data, error } = await db.from('plans').select('*').order('sort_order')
    if (error) {
      console.error('[admin plans] load failed:', error.message)
      return res.status(500).json({ error: 'Failed to load plans' })
    }
    return res.status(200).json({ plans: data || [] })
  }

  if (req.method === 'POST') {
    const input = checkPlanInput(req.body, 'create')
    if (!input.ok) return res.status(400).json({ error: input.error })
    const { data, error } = await db.from('plans').insert({ id: uuidv4(), ...input.values }).select().single()
    if (error) {
      console.error('[admin plans] create failed:', error.message)
      return res.status(500).json({ error: 'Failed to create plan' })
    }
    await logAction({ userId: admin.userId, action: 'admin_plan_create', resource: 'plan', resourceId: data?.id, details: { name: input.values.name }, ipAddress: getClientIp(req) })
    return res.status(201).json({ plan: data })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
