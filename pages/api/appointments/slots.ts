import type { NextApiRequest, NextApiResponse } from 'next'
import { isDateKey } from '@/lib/appointments/core'
import { availableSlots, ensureSettings, isUuid, loadServices, loadStaff, requireScheduling, sendError, todayKey } from '@/lib/appointments/server'

// GET /api/appointments/slots?service_id&date=YYYY-MM-DD&days=1&staff_id&exclude=<appointment id>
// Dashboard view: ignores the minimum-notice rule (staff may book walk-ins).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireScheduling(req, res, 'appointments')
  if (!ctx) return
  try {
    const { db, userId } = ctx
    const settings = await ensureSettings(db, userId)
    // An appointment that exists can still be moved after its service was switched off.
    const moving = isUuid(req.query.exclude) ? req.query.exclude : undefined
    const service = (await loadServices(db, userId, { activeOnly: !moving })).find(s => s.id === req.query.service_id)
    if (!service) return res.status(400).json({ error: 'Choose a service', code: 'invalid_fields', fields: ['service_id'] })
    const date = isDateKey(req.query.date) ? req.query.date : todayKey(settings.timezone)
    const days = await availableSlots(db, userId, settings, {
      service, staff: await loadStaff(db, userId, { activeOnly: true }),
      staffId: isUuid(req.query.staff_id) ? req.query.staff_id : null, fromDate: date,
      days: Math.min(14, Math.max(1, parseInt(String(req.query.days || '1'), 10) || 1)),
      excludeAppointmentId: moving, ignoreNotice: true,
    })
    return res.status(200).json({ timezone: settings.timezone, days })
  } catch (e) {
    return sendError(res, e)
  }
}
