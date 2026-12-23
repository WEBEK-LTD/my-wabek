import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Auth } from '@/lib/appointments/api-v1'
import { appointmentOut, canCancel, cancelAppointment, ensureSettings, getAppointment, isUuid, rescheduleAppointment, sendError, setAppointmentStatus, str } from '@/lib/appointments/server'
import { apiRecordAccess, rowInAccess } from '@/lib/governance/scope'

/**
 * GET   /api/v1/appointments/:id
 * PATCH /api/v1/appointments/:id  { action: 'cancel', reason?, notify? } | { action: 'reschedule', starts_at, staff_id?, notify? }
 *                                  | { action: 'complete' | 'no_show' | 'confirm' }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Auth(req, res)
  if (!ctx) return
  const { db, userId } = ctx
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const a = await getAppointment(db, userId, id)
    if (!a || !rowInAccess(await apiRecordAccess(ctx.auth), 'appointment', { ...a })) return res.status(404).json({ error: 'Not found' })
    const settings = await ensureSettings(db, userId)
    if (req.method === 'GET') return res.status(200).json({ appointment: appointmentOut(a, settings) })
    if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' })
    const b = (req.body || {}) as Record<string, unknown>
    if (b.action === 'cancel') {
      if (a.status === 'cancelled') return res.status(200).json({ appointment: appointmentOut(a, settings) })
      if (!canCancel(a)) return res.status(400).json({ error: 'This appointment is over', code: 'invalid_status' })
      return res.status(200).json({ appointment: appointmentOut(await cancelAppointment(db, settings, a, { by: 'business', reason: str(b.reason, 300) || 'api', notify: b.notify !== false }), settings) })
    }
    if (b.action === 'reschedule') {
      const r = await rescheduleAppointment(db, settings, a, { startsAt: String(b.starts_at || ''), staffId: isUuid(b.staff_id) ? b.staff_id : null, notify: b.notify !== false })
      if (!r.ok) return res.status(r.code === 'slot_taken' ? 409 : 400).json({ error: r.error, code: r.code })
      return res.status(200).json({ appointment: appointmentOut(r.appointment, settings) })
    }
    if (b.action === 'complete' || b.action === 'no_show' || b.action === 'confirm') {
      const r = await setAppointmentStatus(db, settings, a, b.action)
      if (!r.ok) return res.status(400).json({ error: r.error, code: r.code })
      return res.status(200).json({ appointment: appointmentOut(r.appointment, settings) })
    }
    return res.status(400).json({ error: 'Unknown action' })
  } catch (e) {
    return sendError(res, e)
  }
}
