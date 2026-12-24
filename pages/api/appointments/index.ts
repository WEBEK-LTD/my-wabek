import type { NextApiRequest, NextApiResponse } from 'next'
import { ALL_STATUSES } from '@/lib/appointments/core'
import {
  appointmentOut, bookAppointment, ensureSettings, isUuid, loadSettings, requireScheduling, sendError, sendingOut, str, type AppointmentRow,
} from '@/lib/appointments/server'
import { selectAll } from '@/lib/reports/server'
import { applyBranch } from '@/lib/crm-branches/scope'
import { applyAccess, newContactFields, recordAccess } from '@/lib/governance/scope'

/**
 * GET  /api/appointments?from=ISO&to=ISO&staff_id=&status=&q=   calendar range (max 62 days)
 * POST /api/appointments   { service_id, staff_id?, starts_at, name, phone, email?, notes?, override?, request_deposit?, notify? }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'appointments')
  if (!ctx) return
  const { db, userId, access, user } = ctx
  try {
    if (req.method === 'GET') {
      const from = Date.parse(String(req.query.from || '')) || Date.now() - 7 * 86400_000
      const to = Math.min(Date.parse(String(req.query.to || '')) || from + 31 * 86400_000, from + 62 * 86400_000)
      let q = db.from('appointments').select('*').eq('user_id', userId)
        .gte('starts_at', new Date(from).toISOString()).lt('starts_at', new Date(to).toISOString())
      if (isUuid(req.query.staff_id)) q = q.eq('staff_id', req.query.staff_id)
      q = applyAccess(q, await recordAccess(user), 'appointment')
      q = applyBranch(q, null, isUuid(req.query.branch) || String(req.query.branch) === 'none' ? String(req.query.branch) : null) // &branch=<id>|none
      const statuses = String(req.query.status || '').split(',').filter(s => (ALL_STATUSES as readonly string[]).includes(s))
      if (statuses.length) q = q.in('status', statuses)
      const search = str(req.query.q, 60).replace(/[%,()]/g, '')
      if (search) q = q.or(`customer_name.ilike.%${search}%,customer_phone.ilike.%${search.replace(/[^0-9]/g, '') || search}%`)
      const [rows, settings] = await Promise.all([selectAll<AppointmentRow>(q.order('starts_at').order('id'), 20_000), loadSettings(db, userId)])
      return res.status(200).json({ appointments: rows.map(a => appointmentOut(a, settings)) })
    }
    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      if (!isUuid(b.service_id)) return res.status(400).json({ error: 'Choose a service', code: 'invalid_fields', fields: ['service_id'] })
      const settings = await ensureSettings(db, userId)
      const r = await bookAppointment(db, userId, settings, access, {
        serviceId: b.service_id, staffId: isUuid(b.staff_id) ? b.staff_id : null, startsAt: String(b.starts_at || ''),
        name: str(b.name, 120), phone: String(b.phone || ''), email: str(b.email, 200) || null, notes: str(b.notes, 2000) || null,
        source: 'dashboard', createdBy: user.actualUserId || user.userId, newContact: newContactFields(await recordAccess(user)), override: b.override === true,
        requestDeposit: b.request_deposit === true, notify: b.notify !== false,
      })
      if (!r.ok) return res.status(r.code === 'slot_taken' ? 409 : 400).json({ error: r.error, code: r.code })
      return res.status(201).json({ appointment: appointmentOut(r.appointment, settings), pay_url: r.payUrl || null, risk: r.risk, notified: sendingOut(r.notified) })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
