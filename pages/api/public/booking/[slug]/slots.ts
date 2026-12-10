import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { isDateKey } from '@/lib/appointments/core'
import { accountBySlug, noStore, publicError, publicReadLimit } from '@/lib/appointments/public'
import { availableSlots, isUuid, loadServices, loadStaff, todayKey } from '@/lib/appointments/server'

// GET /api/public/booking/:slug/slots?service_id&date=YYYY-MM-DD&days=1..14&staff_id
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await publicReadLimit(req, res))) return
  noStore(res)
  try {
    const acc = await accountBySlug(req.query.slug)
    if (!acc) return res.status(404).json({ error: 'Not found' })
    const db = supabaseAdmin()
    const uid = acc.settings.user_id
    const service = (await loadServices(db, uid, { activeOnly: true, publicOnly: true })).find(s => s.id === req.query.service_id)
    if (!service) return res.status(404).json({ error: 'Service not found' })
    const date = isDateKey(req.query.date) ? req.query.date : todayKey(acc.settings.timezone)
    const days = await availableSlots(db, uid, acc.settings, {
      service, staff: await loadStaff(db, uid, { activeOnly: true }), staffId: isUuid(req.query.staff_id) ? req.query.staff_id : null,
      fromDate: date, days: Math.min(14, Math.max(1, parseInt(String(req.query.days || '7'), 10) || 7)),
    })
    return res.status(200).json({ timezone: acc.settings.timezone, days })
  } catch (e) {
    return publicError(res, e)
  }
}
