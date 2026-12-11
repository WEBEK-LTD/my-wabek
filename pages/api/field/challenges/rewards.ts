// POST /api/field/challenges/rewards { reward_id, approve: boolean, note? } — a manager approves or rejects a prize.
import type { NextApiRequest, NextApiResponse } from 'next'
import { decideReward } from '@/lib/field-team/challenges'
import { HttpError, badRequest, body, isUuid, requireField, sendError, str } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireField(req, res, 'challenges')
  if (!ctx) return
  try {
    if (!ctx.isManager) throw new HttpError(403, 'manager_only', 'Only the owner or an admin can approve rewards')
    const b = body(req)
    if (!isUuid(b.reward_id) || typeof b.approve !== 'boolean') throw badRequest('invalid_input', 'reward_id and approve are required')
    const r = await decideReward(ctx.db, ctx.ownerId, b.reward_id, b.approve, ctx.actorId, str(b.note, 300))
    if (!r) throw new HttpError(409, 'already_decided', 'This reward was already decided')
    return res.status(200).json({ ok: true })
  } catch (e) {
    return sendError(res, e, 'field/challenges/rewards')
  }
}
