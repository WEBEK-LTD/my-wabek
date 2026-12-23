import type { NextApiRequest, NextApiResponse } from 'next'
import { isDateKey } from '@/lib/appointments/core'
import { typedPhone } from '@/lib/country-code'
import { selectAll } from '@/lib/reports/server'
import { joinWaitlist } from '@/lib/appointments/waitlist'
import { check, findOrCreateContact, isUuid, requireScheduling, sendError, str } from '@/lib/appointments/server'
import { CUSTOMER_NOT_OPEN, applyContactAccess, innerContact, newContactFields, recipientOutOfScope, recordAccess } from '@/lib/governance/scope'

// GET /api/appointments/waitlist?status= · POST { service_id, staff_id?, phone, name?, preferred_date?, notes? }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'appointments')
  if (!ctx) return
  const { db, userId } = ctx
  try {
    const seen = await recordAccess(ctx.user)
    if (req.method === 'GET') {
      const st = String(req.query.status || 'open')
      let q = applyContactAccess(db.from('appointment_waitlist').select(innerContact('*', seen)).eq('user_id', userId), seen)
      q = st === 'all' ? q : st === 'open' ? q.in('status', ['waiting', 'offered']) : q.eq('status', st)
      return res.status(200).json({ waitlist: await selectAll(q.order('created_at').order('id'), 10_000) })
    }
    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      const phone = await typedPhone(db, userId, b.phone)
      const bad = [!isUuid(b.service_id) && 'service_id', !phone && 'phone', b.preferred_date && !isDateKey(b.preferred_date) && 'preferred_date'].filter(Boolean)
      if (!phone || bad.length) return res.status(400).json({ error: `Invalid value: ${bad.join(', ')}`, code: 'invalid_fields', fields: bad })
      const { data: svc } = await db.from('appointment_services').select('id').eq('id', b.service_id as string).eq('user_id', userId).maybeSingle()
      if (!svc) return res.status(400).json({ error: 'Choose a service', code: 'invalid_fields', fields: ['service_id'] })
      const name = str(b.name, 120) || null
      // The waitlist belongs to whoever has the customer.
      if (await recipientOutOfScope(seen, { phone })) return res.status(400).json(CUSTOMER_NOT_OPEN)
      const contactId = await findOrCreateContact(db, userId, phone, name, null, { ...newContactFields(seen), source: 'manual' })
      const row = await joinWaitlist(db, userId, { serviceId: b.service_id as string, staffId: isUuid(b.staff_id) ? b.staff_id : null, phone, name, preferredDate: (b.preferred_date as string) || null, notes: str(b.notes, 500) || null, contactId })
      return res.status(201).json({ id: row.id })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
