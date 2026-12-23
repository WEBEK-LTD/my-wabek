import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Delivery } from '@/lib/delivery/api-v1'
import { changeStatus, getJob, jobDetail, reassign, sendError, isUuid } from '@/lib/delivery/server'
import { isDateKey, isFailureReason, isJobStatus } from '@/lib/delivery/core'

/**
 * GET   /api/v1/delivery/jobs/:id  (crm:read) → { job } with timeline
 * PATCH /api/v1/delivery/jobs/:id  (crm:write) { status, reason?, note?, notify? } | { courier_id: uuid|null, route_date? }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Delivery(req, res, ['GET', 'PATCH'])
  if (!ctx) return
  try {
    let job = await getJob(ctx.db, ctx.ownerId, String(req.query.id || ''), ctx.records)
    if (req.method === 'PATCH') {
      const b = (req.body || {}) as Record<string, unknown>
      if (b.courier_id !== undefined) job = await reassign(ctx.db, job, { courierId: isUuid(b.courier_id) ? b.courier_id : null, routeDate: isDateKey(b.route_date) ? b.route_date : null }, ctx.actorId) || job
      if (b.status !== undefined) {
        if (!isJobStatus(b.status)) return res.status(400).json({ error: 'Unknown status', code: 'invalid_status' })
        job = await changeStatus(ctx.db, job, { to: b.status, reason: isFailureReason(b.reason) ? b.reason : null, note: typeof b.note === 'string' ? b.note : null, notify: b.notify !== false }, { kind: 'api', id: ctx.actorId })
      }
    }
    return res.status(200).json({ job: await jobDetail(ctx.db, job) })
  } catch (e) { return sendError(res, e) }
}
