import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { isDateKey } from '@/lib/appointments/core'
import { businessOut, noStore, publicError, publicReadLimit, publicWriteLimit } from '@/lib/appointments/public'
import { refreshPayment } from '@/lib/appointments/payments'
import {
  availableSlots, cancelAppointment, isUuid, loadServices, loadSettings, loadStaff, markPaymentPaid, planAccess, rescheduleAppointment,
  type AppointmentRow,
} from '@/lib/appointments/server'

const TOKEN_RE = /^[a-f0-9]{24,80}$/

/**
 * GET  /api/public/booking/manage/:token[?slots_date=YYYY-MM-DD]   the customer's appointment (+ free times to move to)
 * POST /api/public/booking/manage/:token   { action: 'cancel' } | { action: 'reschedule', starts_at, staff_id? } | { action: 'check_payment' }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const token = String(req.query.token || '')
  if (!TOKEN_RE.test(token)) return res.status(404).json({ error: 'Not found' })
  if (!(await (req.method === 'GET' ? publicReadLimit : publicWriteLimit)(req, res))) return
  noStore(res)
  try {
    const db = supabaseAdmin()
    const { data } = await db.from('appointments').select('*').eq('manage_token', token).maybeSingle()
    let a = data as AppointmentRow | null
    if (!a) return res.status(404).json({ error: 'Not found' })
    const settings = await loadSettings(db, a.user_id)
    const access = await planAccess(a.user_id)
    if (!access.appointments) return res.status(404).json({ error: 'Not found' })
    const services = await loadServices(db, a.user_id)
    const service = services.find(s => s.id === a!.service_id) || null
    const upcoming = Date.parse(a.starts_at) > Date.now()
    const active = ['pending', 'confirmed', 'pending_payment'].includes(a.status)
    const canChange = active && upcoming && settings.allow_customer_cancel && Date.parse(a.starts_at) - Date.now() >= settings.cancel_notice_min * 60_000

    const out = async (row: AppointmentRow, extra: Record<string, unknown> = {}) => {
      const { data: staff } = row.staff_id ? await db.from('appointment_staff').select('name').eq('id', row.staff_id).maybeSingle() : { data: null }
      const { data: pay } = row.payment_id && row.deposit_status === 'pending' ? await db.from('appointment_payments').select('url, status').eq('id', row.payment_id).maybeSingle() : { data: null }
      return {
        business: businessOut(settings),
        appointment: {
          status: row.status, starts_at: row.starts_at, ends_at: row.ends_at, customer_name: row.customer_name,
          service: service ? { id: service.id, name: service.name, duration_min: service.duration_min, price: Number(service.price) || 0 } : null,
          staff_name: (staff as { name?: string } | null)?.name || null, staff_id: row.staff_id,
          deposit_amount: Number(row.deposit_amount) || 0, deposit_status: row.deposit_status, currency: row.currency,
          pay_url: (pay as { url?: string; status?: string } | null)?.status === 'pending' ? (pay as { url?: string }).url : null,
          hold_expires_at: row.hold_expires_at, can_cancel: canChange, can_reschedule: canChange && !!service,
        },
        ...extra,
      }
    }

    if (req.method === 'GET') {
      if (isDateKey(req.query.slots_date) && canChange && service) {
        const days = await availableSlots(db, a.user_id, settings, { service, staff: await loadStaff(db, a.user_id, { activeOnly: true }), fromDate: req.query.slots_date, days: 7, excludeAppointmentId: a.id })
        return res.status(200).json(await out(a, { days }))
      }
      return res.status(200).json(await out(a))
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const b = (req.body || {}) as Record<string, unknown>
    if (b.action === 'check_payment') {
      if (a.payment_id && a.deposit_status === 'pending') {
        const { data: pay } = await db.from('appointment_payments').select('id, user_id, external_id, status').eq('id', a.payment_id).maybeSingle()
        if (pay && (await refreshPayment(db, settings, pay as never)) === 'paid') {
          await markPaymentPaid(db, a.payment_id)
          a = ((await db.from('appointments').select('*').eq('id', a.id).single()).data as AppointmentRow) || a
        }
      }
      return res.status(200).json(await out(a))
    }
    if (!canChange) return res.status(400).json({ error: 'This appointment can no longer be changed online', code: 'not_changeable' })
    if (b.action === 'cancel') {
      a = await cancelAppointment(db, settings, a, { by: 'customer' })
      return res.status(200).json(await out(a))
    }
    if (b.action === 'reschedule') {
      const r = await rescheduleAppointment(db, settings, a, { startsAt: String(b.starts_at || ''), staffId: isUuid(b.staff_id) ? b.staff_id : null })
      if (!r.ok) return res.status(r.code === 'slot_taken' ? 409 : 400).json({ error: r.error, code: r.code })
      return res.status(200).json(await out(r.appointment))
    }
    return res.status(400).json({ error: 'Unknown action' })
  } catch (e) {
    return publicError(res, e)
  }
}
