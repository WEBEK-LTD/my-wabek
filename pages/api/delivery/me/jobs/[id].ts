import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCourierUser, courierAction, sendError } from '@/lib/delivery/server'
import { allow, body, q, PROOF_BODY } from '@/lib/delivery/api'

export const config = PROOF_BODY

/** POST /api/delivery/me/jobs/:id — same actions as the courier link (see /api/delivery/courier/:token/jobs/:id). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const ctx = await requireCourierUser(req, res)
  if (!ctx) return
  try {
    return res.status(200).json({ job: await courierAction(ctx.db, ctx.courier, q(req, 'id'), body(req)) })
  } catch (e) { return sendError(res, e) }
}
