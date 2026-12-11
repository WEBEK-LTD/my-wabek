import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError } from '@/lib/insights/server'
import { computeInsights } from '@/lib/insights/compute'
import { hitRateLimit } from '@/lib/middleware'

export const config = { maxDuration: 26 }

// POST /api/crm/insights/recompute → { run } — at most once a minute per account.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'insights', { feature: ['allow_churn_forecast', 'allow_rfm'], methods: ['POST'], write: false })
  if (!ctx) return
  if (!(await hitRateLimit(`insights:recompute:${ctx.ownerId}`, 1, 60))) {
    res.setHeader('Retry-After', '60')
    return res.status(429).json({ error: 'Insights were just refreshed. Try again in a minute.', code: 'rate_limited' })
  }
  try {
    const run = await computeInsights(ctx.ownerId, 'manual')
    return res.status(200).json({ run })
  } catch (e) { return ibDbError(res, e, 'insights recompute') }
}
