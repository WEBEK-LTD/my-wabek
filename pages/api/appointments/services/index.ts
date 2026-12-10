import type { NextApiRequest, NextApiResponse } from 'next'
import { parseService } from '@/lib/appointments/validate'
import { check, loadServices, requireScheduling, sendError } from '@/lib/appointments/server'

// GET /api/appointments/services · POST create
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'appointments')
  if (!ctx) return
  const { db, userId } = ctx
  try {
    if (req.method === 'GET') return res.status(200).json({ services: await loadServices(db, userId) })
    if (req.method === 'POST') {
      const p = parseService(req.body || {}, true)
      if (!p.ok) return res.status(400).json({ error: `Invalid value: ${p.fields.join(', ')}`, code: 'invalid_fields', fields: p.fields })
      const { count } = await db.from('appointment_services').select('id', { count: 'exact', head: true }).eq('user_id', userId)
      if ((count || 0) >= 200) return res.status(400).json({ error: 'Too many services', code: 'limit' })
      const row = check(await db.from('appointment_services').insert({ ...p.value, user_id: userId, sort_order: count || 0 }).select('*').single()) as { id: string }
      if (p.staffIds?.length) await setServiceStaff(db, userId, row.id, p.staffIds)
      const services = await loadServices(db, userId)
      return res.status(201).json({ service: services.find(s => s.id === row.id) })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}

/** Replaces the staff members who perform a service (only the account's own staff). */
export async function setServiceStaff(db: import('@/lib/appointments/server').DB, userId: string, serviceId: string, staffIds: string[]) {
  const { data: own } = await db.from('appointment_staff').select('id').eq('user_id', userId).in('id', staffIds.length ? staffIds : ['00000000-0000-0000-0000-000000000000'])
  const ids = (own || []).map((r: { id: string }) => r.id)
  check(await db.from('appointment_service_staff').delete().eq('service_id', serviceId).eq('user_id', userId).select('service_id'))
  if (ids.length) check(await db.from('appointment_service_staff').insert(ids.map(staff_id => ({ service_id: serviceId, staff_id, user_id: userId }))).select('service_id'))
}
