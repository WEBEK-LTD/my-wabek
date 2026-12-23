import type { NextApiRequest, NextApiResponse } from 'next'
import { ALL_STATUSES } from '@/lib/appointments/core'
import { v1Auth } from '@/lib/appointments/api-v1'
import { appointmentOut, bookAppointment, check, cleanPhoneOrNull, ensureSettings, isUuid, loadSettings, sendError, str } from '@/lib/appointments/server'
import { storedForms } from '@/lib/integrations/util'
import { apiRecordAccess, applyAccess, newContactFields } from '@/lib/governance/scope'

/**
 * GET  /api/v1/appointments?from&to&status&phone&staff_id   (max 62 days, 500 rows)
 * POST /api/v1/appointments  { service_id, staff_id?, starts_at, name, phone, email?, notes?, notify? }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Auth(req, res)
  if (!ctx) return
  const { db, userId, access } = ctx
  try {
    const seen = await apiRecordAccess(ctx.auth)
    if (req.method === 'GET') {
      const from = Date.parse(String(req.query.from || '')) || Date.now()
      const to = Math.min(Date.parse(String(req.query.to || '')) || from + 31 * 86400_000, from + 62 * 86400_000)
      let q = applyAccess(db.from('appointments').select('*').eq('user_id', userId).gte('starts_at', new Date(from).toISOString()).lt('starts_at', new Date(to).toISOString()), seen, 'appointment')
      const statuses = String(req.query.status || '').split(',').filter(s => (ALL_STATUSES as readonly string[]).includes(s))
      if (statuses.length) q = q.in('status', statuses)
      const phone = cleanPhoneOrNull(req.query.phone)
      if (phone) q = q.in('customer_phone', storedForms(phone))
      if (isUuid(req.query.staff_id)) q = q.eq('staff_id', req.query.staff_id)
      const [found, settings] = await Promise.all([q.order('starts_at').limit(500), loadSettings(db, userId)])
      const rows = (check(found) || []) as never[]
      return res.status(200).json({ appointments: rows.map(a => appointmentOut(a, settings)) })
    }
    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      if (!isUuid(b.service_id)) return res.status(400).json({ error: 'service_id is required', code: 'invalid_fields', fields: ['service_id'] })
      const settings = await ensureSettings(db, userId)
      const r = await bookAppointment(db, userId, settings, access, {
        serviceId: b.service_id, staffId: isUuid(b.staff_id) ? b.staff_id : null, startsAt: String(b.starts_at || ''),
        name: str(b.name, 120), phone: String(b.phone || ''), email: str(b.email, 200) || null, notes: str(b.notes, 2000) || null,
        source: 'api', createdBy: seen.memberId, newContact: newContactFields(seen), notify: b.notify !== false,
      })
      if (!r.ok) return res.status(r.code === 'slot_taken' ? 409 : 400).json({ error: r.error, code: r.code })
      return res.status(201).json({ appointment: appointmentOut(r.appointment, settings) })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
