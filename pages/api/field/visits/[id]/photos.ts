// POST /api/field/visits/:id/photos { data: base64 | data URL, taken_at?, op_id? } → visit (photo appended; op_id makes retries safe)
import type { NextApiRequest, NextApiResponse } from 'next'
import { addVisitPhoto, loadVisit, photoUrls } from '@/lib/field-team/visits'
import { HttpError, body, requireField, sendError } from '@/lib/field-team/server'

export const config = { api: { bodyParser: { sizeLimit: '9mb' } } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireField(req, res, 'map')
  if (!ctx) return
  try {
    const v = await loadVisit(ctx.db, ctx.ownerId, String(req.query.id || ''))
    if (!v) throw new HttpError(404, 'not_found', 'Visit not found')
    const updated = await addVisitPhoto(ctx, v, body(req))
    return res.status(201).json({ visit: updated, photos: await photoUrls(updated) })
  } catch (e) {
    return sendError(res, e, 'field/visits/photos')
  }
}
