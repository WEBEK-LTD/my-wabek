import type { NextApiRequest, NextApiResponse } from 'next'
import { ensureSettings, check, isUuid, markPaymentPaid, requireScheduling, sendError, sendingOut, str } from '@/lib/appointments/server'
import { closePayment } from '@/lib/appointments/payments'
import { selectAll } from '@/lib/reports/server'
import { attendance, cancelRegistration, eventPageUrl, registerForEvent, registrationCounts, resend, ticketPageUrl, type EventRow, type RegistrationRow } from '@/lib/appointments/events'
import { parseEvent } from '@/lib/appointments/event-input'
import { customerRowsInAccess, OUT_OF_SCOPE, recordAccess } from '@/lib/governance/scope'

/**
 * GET    /api/events/:id     event + registrations + attendance report
 * PUT    /api/events/:id     update
 * POST   /api/events/:id     { action: 'add', name, phone, email?, comp?, over? } | { action: 'resend' | 'cancel' | 'refunded' | 'undo_checkin', registration_id }
 * DELETE /api/events/:id
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'events')
  if (!ctx) return
  const { db, userId, access } = ctx
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const ev = check(await db.from('crm_events').select('*').eq('id', id).eq('user_id', userId).maybeSingle()) as EventRow | null
    if (!ev) return res.status(404).json({ error: 'Not found' })
    // Attendance counts everybody; the list shows a person limited to own records their customers only.
    const records = await recordAccess(ctx.user)
    const settings = await ensureSettings(db, userId)
    const view = async (e: EventRow) => {
      const [regs, counts] = await Promise.all([
        selectAll<RegistrationRow>(db.from('event_registrations').select('*').eq('event_id', e.id).order('created_at', { ascending: false }).order('id')),
        registrationCounts(db, [e.id]),
      ])
      const seen = await customerRowsInAccess(records, regs)
      // Cancelled, but the money arrived: somebody has to send it back.
      const paid = new Set<string>()
      const payments = seen.filter(r => r.status === 'cancelled' && r.payment_id).map(r => r.payment_id as string)
      for (let i = 0; i < payments.length; i += 200) {
        const rows = check(await db.from('appointment_payments').select('id').in('id', payments.slice(i, i + 200)).eq('status', 'paid')) as { id: string }[]
        for (const x of rows || []) paid.add(x.id)
      }
      return {
        event: { ...e, price: Number(e.price) || 0, url: eventPageUrl(e.slug) }, timezone: settings.timezone,
        registrations: seen.map(r => ({ ...r, ticket_url: ticketPageUrl(r.ticket_code), refund_due: r.status === 'cancelled' && !!r.payment_id && paid.has(r.payment_id) })),
        attendance: attendance(counts.get(e.id) || {}),
      }
    }
    if (req.method === 'GET') return res.status(200).json(await view(ev))
    if (req.method === 'PUT') {
      const p = parseEvent(req.body || {}, false)
      if (!p.ok) return res.status(400).json({ error: `Invalid value: ${p.fields.join(', ')}`, code: 'invalid_fields', fields: p.fields })
      if (Number(p.value.price) > 0 && !access.deposits) return res.status(403).json({ error: 'Your plan does not include paid registrations', code: 'plan_feature', feature: 'allow_booking_deposits', upgrade_required: true })
      if (p.value.slug && p.value.slug !== ev.slug) {
        const { data: taken } = await db.from('crm_events').select('id').eq('slug', p.value.slug as string).neq('id', id).maybeSingle()
        if (taken) return res.status(409).json({ error: 'This link is already taken', code: 'slug_taken' })
      }
      const row = check(await db.from('crm_events').update({ ...p.value, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', userId).select('*').single()) as EventRow
      return res.status(200).json(await view(row))
    }
    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      if (b.action === 'add') {
        const name = str(b.name, 120)
        if (!name) return res.status(400).json({ error: 'Name is required', code: 'invalid_fields', fields: ['name'] })
        const r = await registerForEvent(db, settings, ev, { name, phone: String(b.phone || ''), email: str(b.email, 200) || null, staff: true, skipPayment: b.comp === true, overCapacity: b.over === true })
        if (!r.ok) return res.status(r.code === 'full' ? 409 : 400).json({ error: r.error, code: r.code })
        return res.status(200).json({ ...(await view(ev)), added: !r.already, notified: sendingOut(r.notified), pay_url: r.payUrl || null })
      }
      if (!isUuid(b.registration_id)) return res.status(400).json({ error: 'Invalid registration' })
      const reg = check(await db.from('event_registrations').select('*').eq('id', b.registration_id).eq('event_id', id).maybeSingle()) as RegistrationRow | null
      if (!reg) return res.status(404).json({ error: 'Not found' })
      if (!(await customerRowsInAccess(records, [reg])).length) return res.status(404).json(OUT_OF_SCOPE)
      if (b.action === 'resend') {
        if (reg.status === 'cancelled') return res.status(400).json({ error: 'No ticket to send', code: 'invalid_status' })
        const r = await resend(db, settings, ev, reg)
        return r.ok ? res.status(200).json({ sent: true }) : res.status(502).json({ error: 'The WhatsApp message could not be sent', code: 'send_failed', reason: r.error || null })
      }
      if (b.action === 'cancel') await cancelRegistration(db, settings, reg, 'staff')
      else if (b.action === 'refunded') {
        if (reg.status !== 'cancelled' || !reg.payment_id) return res.status(400).json({ error: 'There is no payment to refund', code: 'invalid_status' })
        check(await db.from('appointment_payments').update({ status: 'refunded' }).eq('id', reg.payment_id).eq('user_id', userId).eq('status', 'paid').select('id'))
      }
      else if (b.action === 'undo_checkin') check(await db.from('event_registrations').update({ status: 'registered', checked_in_at: null, checked_in_by: null }).eq('id', reg.id).eq('status', 'checked_in').select('id'))
      else return res.status(400).json({ error: 'Unknown action' })
      return res.status(200).json(await view(ev))
    }
    if (req.method === 'DELETE') {
      // Nobody can pay for it any more; a payment that is already on its way is reported to the owner.
      const waiting = await selectAll<{ payment_id: string }>(db.from('event_registrations').select('payment_id').eq('event_id', id).eq('status', 'pending_payment').not('payment_id', 'is', null).order('id'))
      const late: string[] = []
      for (const w of waiting) if ((await closePayment(db, settings, w.payment_id)) === 'paid') late.push(w.payment_id)
      check(await db.from('crm_events').delete().eq('id', id).eq('user_id', userId).select('id'))
      for (const paymentId of late) await markPaymentPaid(db, paymentId).catch(e => console.error('[events] late payment:', (e as Error)?.message))
      return res.status(200).json({ deleted: true })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
