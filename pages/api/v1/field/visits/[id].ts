// Public API — one field visit (#120).
//   GET   /api/v1/field/visits/:id   (crm:read)
//   PATCH /api/v1/field/visits/:id { status?, outcome?, notes?, planned_date?, rep_id?, checkin_at?, checkin_lat?, checkin_lng?, checkout_at?, base_version? }   (crm:write)
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireFieldApi } from '@/lib/field-team/v1'
import { loadVisit, updateVisit } from '@/lib/field-team/visits'
import { HttpError, body, sendError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'PATCH', 'OPTIONS'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireFieldApi(req, res, 'map')
  if (!ctx) return
  try {
    const v = await loadVisit(ctx.db, ctx.ownerId, String(req.query.id || ''))
    if (!v) throw new HttpError(404, 'not_found', 'Visit not found')
    if (req.method === 'GET') return res.status(200).json({ visit: v })
    const r = await updateVisit(ctx, v, body(req))
    return res.status(200).json(r)
  } catch (e) {
    return sendError(res, e, 'v1/field/visits')
  }
}
