import type { NextApiRequest, NextApiResponse } from 'next'
import { check, isUuid, requireScheduling, sendError } from '@/lib/appointments/server'

// DELETE /api/appointments/time-off/:id (manual entries; Google blocks come back on the next sync)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'appointments')
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  if (req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const rows = check(await ctx.db.from('appointment_time_off').delete().eq('id', id).eq('user_id', ctx.userId).eq('source', 'manual').select('id')) as unknown[]
    if (!rows?.length) return res.status(404).json({ error: 'Not found' })
    return res.status(200).json({ deleted: true })
  } catch (e) {
    return sendError(res, e)
  }
}
