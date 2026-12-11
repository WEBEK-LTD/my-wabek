import type { NextApiRequest, NextApiResponse } from 'next'
import { isDateKey } from '@/lib/appointments/core'
import { v1Auth } from '@/lib/appointments/api-v1'
import { availableSlots, ensureSettings, isUuid, loadServices, loadStaff, sendError, todayKey } from '@/lib/appointments/server'

// GET /api/v1/appointments/slots?service_id&date=YYYY-MM-DD&days=1..14&staff_id — free start times (UTC ISO).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Auth(req, res)
  if (!ctx) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const settings = await ensureSettings(ctx.db, ctx.userId)
    const service = (await loadServices(ctx.db, ctx.userId, { activeOnly: true })).find(s => s.id === req.query.service_id)
    if (!service) return res.status(400).json({ error: 'service_id is required', code: 'invalid_fields', fields: ['service_id'] })
    const days = await availableSlots(ctx.db, ctx.userId, settings, {
      service, staff: await loadStaff(ctx.db, ctx.userId, { activeOnly: true }), staffId: isUuid(req.query.staff_id) ? req.query.staff_id : null,
      fromDate: isDateKey(req.query.date) ? req.query.date : todayKey(settings.timezone),
      days: Math.min(14, Math.max(1, parseInt(String(req.query.days || '1'), 10) || 1)),
    })
    return res.status(200).json({ timezone: settings.timezone, days })
  } catch (e) {
    return sendError(res, e)
  }
}
