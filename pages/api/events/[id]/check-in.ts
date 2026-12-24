import type { NextApiRequest, NextApiResponse } from 'next'
import { checkIn, attendance, registrationCounts } from '@/lib/appointments/events'
import { isUuid, requireScheduling, sendError } from '@/lib/appointments/server'

// POST /api/events/:id/check-in { code } — the scanned QR text (ticket URL or code).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireScheduling(req, res, 'events', { write: true })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const { data: ev } = await ctx.db.from('crm_events').select('id').eq('id', id).eq('user_id', ctx.userId).maybeSingle()
    if (!ev) return res.status(404).json({ error: 'Not found' })
    const r = await checkIn(ctx.db, ctx.userId, id, (req.body || {}).code, ctx.user.actualUserId || ctx.user.userId)
    return res.status(200).json({ ...r, attendance: attendance((await registrationCounts(ctx.db, [id])).get(id) || {}) })
  } catch (e) {
    return sendError(res, e)
  }
}
