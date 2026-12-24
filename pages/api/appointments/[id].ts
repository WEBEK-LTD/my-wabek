import type { NextApiRequest, NextApiResponse } from 'next'
import { cleanPhone, riskLevel } from '@/lib/appointments/core'
import { storedForms } from '@/lib/integrations/util'
import {
  appointmentOut, canCancel, cancelAppointment, check, depositLink, ensureSettings, getAppointment, isUuid, notifyCustomer, rescheduleAppointment,
  requireScheduling, riskFor, sendError, sendingOut, setAppointmentStatus, str, type AppointmentRow, type ChangeResult,
} from '@/lib/appointments/server'
import type { SendResult } from '@/lib/appointments/messaging'
import { applyAccess, recordAccess, rowInAccess } from '@/lib/governance/scope'

/**
 * GET   /api/appointments/:id      appointment + customer history (no-show risk)
 * PATCH /api/appointments/:id      { action: 'confirm' | 'complete' | 'no_show' | 'cancel' | 'reschedule' | 'refunded' | 'notes' | 'resend', ... }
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
    const settings = await ensureSettings(db, userId)
    if (req.method === 'GET') {
      const risk = a.customer_phone ? await riskFor(db, userId, a.customer_phone, Date.parse(a.starts_at), a.deposit_status === 'paid', !!a.customer_confirmed_at) : null
      const { data: history } = a.customer_phone
        ? await applyAccess(db.from('appointments').select('id, starts_at, status, service_id').eq('user_id', userId).in('customer_phone', storedForms(cleanPhone(a.customer_phone))).neq('id', a.id), seen, 'appointment').order('starts_at', { ascending: false }).limit(10)
        : { data: [] }
      return res.status(200).json({ appointment: appointmentOut(a, settings), risk: risk ? { score: risk.score, level: riskLevel(risk.score, settings.no_show_threshold), reasons: risk.reasons, history: risk.history } : null, history: history || [] })
    }
    if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' })
    const b = (req.body || {}) as Record<string, unknown>
    const done = (row: AppointmentRow, notified?: SendResult) => res.status(200).json({ appointment: appointmentOut(row, settings), notified: sendingOut(notified) })
    const changed = (r: ChangeResult) => (r.ok ? done(r.appointment, r.notified) : res.status(r.code === 'slot_taken' ? 409 : 400).json({ error: r.error, code: r.code }))
    const wrong = (error: string) => res.status(400).json({ error, code: 'invalid_status' })
    switch (b.action) {
      case 'confirm':
      case 'complete':
      case 'no_show':
        return changed(await setAppointmentStatus(db, settings, a, b.action))
      case 'cancel':
        if (a.status !== 'cancelled' && !canCancel(a)) return wrong('This appointment is over')
        return done(a.status === 'cancelled' ? a : await cancelAppointment(db, settings, a, { by: 'business', reason: str(b.reason, 300) || 'business', notify: b.notify !== false }))
      case 'reschedule':
        return changed(await rescheduleAppointment(db, settings, a, { startsAt: String(b.starts_at || ''), staffId: isUuid(b.staff_id) ? b.staff_id : null, override: b.override === true, notify: b.notify !== false }))
      case 'refunded': {
        if (a.deposit_status !== 'paid') return wrong('There is no deposit to refund')
        const row = check(await db.from('appointments').update({ deposit_status: 'refunded', updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', userId).eq('deposit_status', 'paid').select('*').maybeSingle()) as AppointmentRow | null
        if (row?.payment_id) await db.from('appointment_payments').update({ status: 'refunded' }).eq('id', row.payment_id)
        return done(row || (await getAppointment(db, userId, id)) || a)
      }
      case 'notes':
        return done(check(await db.from('appointments').update({ notes: str(b.notes, 2000) || null, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', userId).select('*').single()) as AppointmentRow)
      case 'resend': {
        let row = a, sending: SendResult
        if (a.status === 'pending_payment') {
          // The deposit message again, with a new payment page when the old one is closed.
          const link = await depositLink(db, settings, a).catch(() => null)
          if (!link) return res.status(400).json({ error: 'The payment link could not be created', code: 'payment_failed' })
          row = link.appointment
          sending = await notifyCustomer(db, settings, row, 'pending_payment', { payUrl: link.url })
        } else if (a.status === 'pending' || a.status === 'confirmed') sending = await notifyCustomer(db, settings, a, a.status === 'pending' ? 'booked_ask' : 'booked')
        else return wrong('Nothing to send for this appointment')
        return sending.ok ? res.status(200).json({ sent: true, appointment: appointmentOut(row, settings) })
          : res.status(502).json({ error: 'The WhatsApp message could not be sent', code: 'send_failed', reason: sending.error || null })
      }
      default:
        return res.status(400).json({ error: 'Unknown action' })
    }
  } catch (e) {
    return sendError(res, e)
  }
}
