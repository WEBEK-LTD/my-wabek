// GET /api/platform-growth/trial/status — the dashboard trial banner: the
// running trial (countdown) or, after it ended, the records that became
// read-only on the Free plan. Any signed-in person of the account.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { allowMethods, dbFail } from '@/lib/platform-growth/http'
import { trialStatus } from '@/lib/platform-growth/trial/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET'])) return
  const user = await requireAuth(req, res)
  if (!user) return
  try {
    const s = await trialStatus(user.userId)
    res.setHeader('Cache-Control', 'private, no-store')
    return res.status(200).json(s)
  } catch (e) {
    return dbFail(res, 'trial status', e as { message?: string; code?: string })
  }
}
