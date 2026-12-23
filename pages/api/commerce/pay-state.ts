// GET /api/commerce/pay-state?p=<payment id> — public: paid | pending | failed, for the page after paying.
import type { NextApiRequest, NextApiResponse } from 'next'
import { rateLimitAsync } from '@/lib/middleware'
import { allow, q } from '@/lib/commerce/api'
import { payState } from '@/lib/commerce/pay-state'

const limiter = rateLimitAsync({ maxRequests: 120, windowMs: 60 * 1000 })

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET'])) return
  if (!(await limiter(req, res))) return
  res.setHeader('Cache-Control', 'no-store')
  try {
    const r = await payState(q(req, 'p'))
    return r ? res.status(200).json({ state: r.state }) : res.status(404).json({ error: 'Not found' })
  } catch (e) {
    console.error('[commerce] pay state:', (e as Error)?.message)
    return res.status(503).json({ error: 'Try again' })
  }
}
