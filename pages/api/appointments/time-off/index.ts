import type { NextApiRequest, NextApiResponse } from 'next'
import { selectAll } from '@/lib/reports/server'
import { check, isUuid, requireScheduling, sendError, str } from '@/lib/appointments/server'

// GET /api/appointments/time-off?from&to&staff_id · POST { staff_id|null, starts_at, ends_at, reason }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'appointments')
  if (!ctx) return
  const { db, userId } = ctx
  try {
    if (req.method === 'GET') {
      const from = Date.parse(String(req.query.from || '')) || Date.now() - 86400_000
      const to = Date.parse(String(req.query.to || '')) || from + 366 * 86400_000
      let q = db.from('appointment_time_off').select('*').eq('user_id', userId).lt('starts_at', new Date(to).toISOString()).gt('ends_at', new Date(from).toISOString())
      if (isUuid(req.query.staff_id)) q = q.or(`staff_id.eq.${req.query.staff_id},staff_id.is.null`)
      return res.status(200).json({ time_off: await selectAll(q.order('starts_at').order('id'), 10_000) })
    }
    if (req.method === 'POST') {
      const b = req.body || {}
      const s = Date.parse(String(b.starts_at || '')), e = Date.parse(String(b.ends_at || ''))
      if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s || e - s > 366 * 86400_000) return res.status(400).json({ error: 'Invalid dates', code: 'invalid_fields', fields: ['starts_at', 'ends_at'] })
      let staffId: string | null = null
      if (b.staff_id) {
        if (!isUuid(b.staff_id)) return res.status(400).json({ error: 'Invalid staff', code: 'invalid_fields', fields: ['staff_id'] })
        const { data: st } = await db.from('appointment_staff').select('id').eq('id', b.staff_id).eq('user_id', userId).maybeSingle()
        if (!st) return res.status(400).json({ error: 'Invalid staff', code: 'invalid_fields', fields: ['staff_id'] })
        staffId = b.staff_id
      }
      const row = check(await db.from('appointment_time_off').insert({ user_id: userId, staff_id: staffId, starts_at: new Date(s).toISOString(), ends_at: new Date(e).toISOString(), reason: str(b.reason, 200) || null, source: 'manual' }).select('*').single())
      return res.status(201).json({ time_off: row })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
