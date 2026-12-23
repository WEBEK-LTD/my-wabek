import type { NextApiRequest, NextApiResponse } from 'next'
import { riskLevel } from '@/lib/appointments/core'
import {
  appointmentOut, cancelAppointment, check, ensureSettings, getAppointment, isUuid, notifyCustomer, rescheduleAppointment,
  requireScheduling, riskFor, sendError, str,
} from '@/lib/appointments/server'
import { pushToGoogle } from '@/lib/appointments/google'
import { applyAccess, recordAccess, rowInAccess } from '@/lib/governance/scope'

/**
 * GET   /api/appointments/:id      appointment + customer history (no-show risk)
 * PATCH /api/appointments/:id      { action: 'confirm' | 'complete' | 'no_show' | 'cancel' | 'reschedule' | 'notes' | 'resend', ... }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'appointments')
  if (!ctx) return
  const { db, userId } = ctx
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const [a, seen] = await Promise.all([getAppointment(db, userId, id), recordAccess(ctx.user)])
    if (!a || !rowInAccess(seen, 'appointment', { ...a })) return res.status(404).json({ error: 'Not found' })
    if (req.method === 'GET') {
      const risk = a.customer_phone ? await riskFor(db, userId, a.customer_phone, Date.parse(a.starts_at), a.deposit_status === 'paid', !!a.customer_confirmed_at) : null
      const { data: history } = a.customer_phone
        ? await applyAccess(db.from('appointments').select('id, starts_at, status, service_id').eq('user_id', userId).eq('customer_phone', a.customer_phone).neq('id', a.id), seen, 'appointment').order('starts_at', { ascending: false }).limit(10)
        : { data: [] }
      return res.status(200).json({ appointment: appointmentOut(a), risk: risk ? { score: risk.score, level: riskLevel(risk.score), reasons: risk.reasons, history: risk.history } : null, history: history || [] })
    }
    if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' })
    const b = (req.body || {}) as Record<string, unknown>
    const settings = await ensureSettings(db, userId)
    const set = async (patch: Record<string, unknown>) =>
      check(await db.from('appointments').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', userId).select('*').single()) as typeof a
    switch (b.action) {
      case 'confirm': {
        if (!['pending', 'pending_payment'].includes(a.status)) return res.status(400).json({ error: 'Only pending appointments can be confirmed', code: 'invalid_status' })
        const upd = await set({ status: 'confirmed', hold_expires_at: null })
        await pushToGoogle(db, settings, upd).catch(() => {})
        return res.status(200).json({ appointment: appointmentOut(upd) })
      }
      case 'complete':
      case 'no_show': {
        if (a.status === 'cancelled') return res.status(400).json({ error: 'This appointment is cancelled', code: 'invalid_status' })
        const upd = await set({ status: b.action === 'complete' ? 'completed' : 'no_show' })
        return res.status(200).json({ appointment: appointmentOut(upd) })
      }
      case 'cancel': {
        if (a.status === 'cancelled') return res.status(200).json({ appointment: appointmentOut(a) })
        const upd = await cancelAppointment(db, settings, a, { by: 'business', reason: str(b.reason, 300) || 'business', notify: b.notify !== false })
        return res.status(200).json({ appointment: appointmentOut(upd) })
      }
      case 'reschedule': {
        if (!['pending', 'confirmed', 'pending_payment'].includes(a.status)) return res.status(400).json({ error: 'This appointment can no longer be moved', code: 'invalid_status' })
        const r = await rescheduleAppointment(db, settings, a, { startsAt: String(b.starts_at || ''), staffId: isUuid(b.staff_id) ? b.staff_id : null, override: b.override === true, notify: b.notify !== false })
        if (!r.ok) return res.status(r.code === 'slot_taken' ? 409 : 400).json({ error: r.error, code: r.code })
        return res.status(200).json({ appointment: appointmentOut(r.appointment) })
      }
      case 'notes': {
        const upd = await set({ notes: str(b.notes, 2000) || null })
        return res.status(200).json({ appointment: appointmentOut(upd) })
      }
      case 'resend': {
        const kind = a.status === 'pending' ? 'booked_ask' : 'booked'
        if (!['pending', 'confirmed'].includes(a.status)) return res.status(400).json({ error: 'Nothing to send for this appointment', code: 'invalid_status' })
        const ok = await notifyCustomer(db, settings, a, kind)
        return ok ? res.status(200).json({ sent: true }) : res.status(502).json({ error: 'The WhatsApp message could not be sent', code: 'send_failed' })
      }
      default:
        return res.status(400).json({ error: 'Unknown action' })
    }
  } catch (e) {
    return sendError(res, e)
  }
}
