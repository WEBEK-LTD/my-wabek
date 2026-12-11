import type { NextApiRequest, NextApiResponse } from 'next'
import { allowMethods } from '@/lib/platform-growth/http'
import { learnerGuard, academyFail } from '@/lib/platform-growth/academy/api'
import { courseDetail } from '@/lib/platform-growth/academy/server'

// GET /api/platform-growth/academy/courses/<slug> — lessons, quiz (without answers), my progress.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET'])) return
  const ctx = await learnerGuard(req, res)
  if (!ctx) return
  try {
    return res.status(200).json(await courseDetail(ctx, String(req.query.slug || '').toLowerCase()))
  } catch (e) { return academyFail(res, 'course', e) }
}
