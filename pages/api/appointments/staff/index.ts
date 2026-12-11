import type { NextApiRequest, NextApiResponse } from 'next'
import { parseStaff } from '@/lib/appointments/validate'
import { check, loadStaff, requireScheduling, sendError, staffPublic, underLimit } from '@/lib/appointments/server'

// GET /api/appointments/staff · POST create (plan: max_booking_staff active staff)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'appointments')
  if (!ctx) return
  const { db, userId, access } = ctx
  try {
    if (req.method === 'GET') {
      const staff = await loadStaff(db, userId)
      return res.status(200).json({ staff: staff.map(staffPublic), limit: access.maxStaff })
    }
    if (req.method === 'POST') {
      const p = parseStaff(req.body || {}, true)
      if (!p.ok) return res.status(400).json({ error: `Invalid value: ${p.fields.join(', ')}`, code: 'invalid_fields', fields: p.fields })
      const { count } = await db.from('appointment_staff').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('is_active', true)
      if (!underLimit(access.maxStaff, count || 0)) {
        return res.status(403).json({ error: `Your plan allows ${access.maxStaff} staff members`, code: 'plan_limit', limit: access.maxStaff, upgrade_required: true })
      }
      const row = check(await db.from('appointment_staff').insert({ ...p.value, user_id: userId, sort_order: count || 0 }).select('*').single())
      return res.status(201).json({ staff: staffPublic(row as never) })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
