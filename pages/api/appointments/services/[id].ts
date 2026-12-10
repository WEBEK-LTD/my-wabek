import type { NextApiRequest, NextApiResponse } from 'next'
import { parseService } from '@/lib/appointments/validate'
import { check, isUuid, loadServices, requireScheduling, sendError } from '@/lib/appointments/server'
import { setServiceStaff } from './index'

// PUT /api/appointments/services/:id · DELETE (archives when it has appointments)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'appointments')
  if (!ctx) return
  const { db, userId } = ctx
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const { data: existing } = await db.from('appointment_services').select('id').eq('id', id).eq('user_id', userId).maybeSingle()
    if (!existing) return res.status(404).json({ error: 'Not found' })
    if (req.method === 'PUT') {
      const p = parseService(req.body || {}, false)
      if (!p.ok) return res.status(400).json({ error: `Invalid value: ${p.fields.join(', ')}`, code: 'invalid_fields', fields: p.fields })
      if (Object.keys(p.value).length) check(await db.from('appointment_services').update({ ...p.value, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', userId).select('id'))
      if (p.staffIds) await setServiceStaff(db, userId, id, p.staffIds)
      return res.status(200).json({ service: (await loadServices(db, userId)).find(s => s.id === id) })
    }
    if (req.method === 'DELETE') {
      const { count } = await db.from('appointments').select('id', { count: 'exact', head: true }).eq('service_id', id)
      if (count) {
        check(await db.from('appointment_services').update({ is_active: false, is_public: false }).eq('id', id).eq('user_id', userId).select('id'))
        return res.status(200).json({ archived: true })
      }
      check(await db.from('appointment_services').delete().eq('id', id).eq('user_id', userId).select('id'))
      return res.status(200).json({ deleted: true })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
