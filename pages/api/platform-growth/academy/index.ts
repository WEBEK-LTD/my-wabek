import type { NextApiRequest, NextApiResponse } from 'next'
import { allowMethods } from '@/lib/platform-growth/http'
import { learnerGuard, academyFail } from '@/lib/platform-growth/academy/api'
import { catalog } from '@/lib/platform-growth/academy/server'

// GET /api/platform-growth/academy — published courses with my progress,
// the reseller certification path and my certificate.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET'])) return
  const ctx = await learnerGuard(req, res)
  if (!ctx) return
  try {
    return res.status(200).json(await catalog(ctx))
  } catch (e) { return academyFail(res, 'catalog', e) }
}
