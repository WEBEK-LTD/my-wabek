import type { NextApiRequest, NextApiResponse } from 'next'
import { requireDelivery, getJob, jobDetail, changeStatus, reassign, setCash, sendError, isManager, isUuid, str, check } from '@/lib/delivery/server'
import { isDateKey, isFailureReason, isJobStatus } from '@/lib/delivery/core'
import { allow, body, q } from '@/lib/delivery/api'

/**
 * GET   /api/delivery/jobs/:id   job + timeline + proof
 * PATCH /api/delivery/jobs/:id   { status, reason?, note?, notify?, without_code? (why, for delivered without the required code) } | { courier_id (uuid|null), route_date? } | { cash_collected, cash_note? (why, for cash already handed over) } (also together with status) | { notes }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'PATCH'])) return
  const ctx = await requireDelivery(req, res)
  if (!ctx) return
  const id = q(req, 'id')
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let job: Record<string, any> = await getJob(ctx.db, ctx.ownerId, id, ctx.records)
    if (req.method === 'PATCH') {
      const b = body(req)
      const actor = { kind: 'staff' as const, id: ctx.actorId }
      if (b.courier_id !== undefined) {
        job = await reassign(ctx.db, job, { courierId: isUuid(b.courier_id) ? b.courier_id : null, routeDate: isDateKey(b.route_date) ? b.route_date : null }, ctx.actorId)
      } else if (isDateKey(b.route_date)) {
        job = check(await ctx.db.from('delivery_jobs').update({ route_date: b.route_date, updated_at: new Date().toISOString() }).eq('id', job.id).eq('user_id', ctx.ownerId).select('*').single()) || job
      }
      if (b.cash_collected !== undefined) { await setCash(ctx.db, job, b.cash_collected, actor, { manager: isManager(ctx.user), note: b.cash_note }); job = await getJob(ctx.db, ctx.ownerId, id, ctx.records) }
      if (b.notes !== undefined) job = check(await ctx.db.from('delivery_jobs').update({ notes: str(b.notes, 1000) || null, updated_at: new Date().toISOString() }).eq('id', job.id).eq('user_id', ctx.ownerId).select('*').single()) || job
      if (b.status !== undefined) {
        if (!isJobStatus(b.status)) return res.status(400).json({ error: 'Unknown status', code: 'invalid_status' })
        job = await changeStatus(ctx.db, job, { to: b.status, reason: isFailureReason(b.reason) ? b.reason : null, note: b.note || null, withoutCode: b.without_code || null, notify: b.notify !== false }, actor)
      }
    }
    return res.status(200).json({ job: await jobDetail(ctx.db, job) })
  } catch (e) { return sendError(res, e) }
}
