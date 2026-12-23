import type { NextApiRequest, NextApiResponse } from 'next'
import { requireDelivery, getJob, jobDetail, sendOtp, verifyOtp, savePhoto, saveSignature, sendError } from '@/lib/delivery/server'
import { allow, body, q } from '@/lib/delivery/api'

export const config = { api: { bodyParser: { sizeLimit: '9mb' } } }

/** POST /api/delivery/jobs/:id/proof  { action: 'otp_send' | 'otp_verify' (code) | 'photo' (data URL) | 'signature' (strokes) } */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const ctx = await requireDelivery(req, res)
  if (!ctx) return
  const b = body(req)
  const actor = { kind: 'staff' as const, id: ctx.actorId }
  try {
    const job = await getJob(ctx.db, ctx.ownerId, q(req, 'id'), ctx.records)
    if (b.action === 'otp_send') await sendOtp(ctx.db, job, actor)
    else if (b.action === 'otp_verify') await verifyOtp(ctx.db, job, String(b.code || ''), actor)
    else if (b.action === 'photo') await savePhoto(ctx.db, job, String(b.photo || ''), actor)
    else if (b.action === 'signature') await saveSignature(ctx.db, job, b.strokes, actor)
    else return res.status(400).json({ error: 'Unknown action', code: 'invalid_action' })
    return res.status(200).json({ job: await jobDetail(ctx.db, await getJob(ctx.db, ctx.ownerId, job.id, ctx.records)) })
  } catch (e) { return sendError(res, e) }
}
