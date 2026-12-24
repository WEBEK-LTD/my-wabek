import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Delivery } from '@/lib/delivery/api-v1'
import { changeStatus, getJob, jobDetail, reassign, sendError, isUuid } from '@/lib/delivery/server'
import { isDateKey, isFailureReason, isJobStatus } from '@/lib/delivery/core'

/**
 * GET   /api/v1/delivery/jobs/:id  (crm:read) → { job } with timeline
 * PATCH /api/v1/delivery/jobs/:id  (crm:write) { status, reason?, note?, notify? } | { courier_id?: uuid|null, route_date? }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Delivery(req, res, ['GET', 'PATCH'])
  if (!ctx) return
  try {
    let job = await getJob(ctx.db, ctx.ownerId, String(req.query.id || ''), ctx.records)
    if (req.method === 'PATCH') {
      const b = (req.body || {}) as Record<string, unknown>
      // Everything is checked first: a wrong value changes nothing.
      if (b.courier_id !== undefined && b.courier_id !== null && !isUuid(b.courier_id)) return res.status(400).json({ error: 'courier_id must be the id of a courier, or null', code: 'courier_not_found' })
      if (b.route_date !== undefined && b.route_date !== null && !isDateKey(b.route_date)) return res.status(400).json({ error: 'route_date must be YYYY-MM-DD', code: 'invalid_fields', fields: ['route_date'] })
      if (b.status !== undefined && !isJobStatus(b.status)) return res.status(400).json({ error: 'Unknown status', code: 'invalid_status' })
      const day = isDateKey(b.route_date) ? b.route_date : null
      // The date alone moves the delivery and keeps its courier.
      if (b.courier_id !== undefined || (day && day !== job.route_date)) {
        const courierId = b.courier_id === undefined ? (job.courier_id as string | null) : isUuid(b.courier_id) ? b.courier_id : null
        job = await reassign(ctx.db, job, { courierId, routeDate: day }, ctx.actorId) || job
      }
      if (isJobStatus(b.status)) {
        job = await changeStatus(ctx.db, job, { to: b.status, reason: isFailureReason(b.reason) ? b.reason : null, note: typeof b.note === 'string' ? b.note : null, notify: b.notify !== false }, { kind: 'api', id: ctx.actorId })
      }
    }
    return res.status(200).json({ job: await jobDetail(ctx.db, job) })
  } catch (e) { return sendError(res, e) }
}
