import type { NextApiRequest, NextApiResponse } from 'next'
import { allowMethods } from '@/lib/platform-growth/http'
import { learnerGuard, academyFail } from '@/lib/platform-growth/academy/api'
import { setLessonDone } from '@/lib/platform-growth/academy/server'

// POST /api/platform-growth/academy/courses/<slug>/lessons/<lessonId> — { done: boolean }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['POST'])) return
  const ctx = await learnerGuard(req, res)
  if (!ctx) return
  try {
    const done = (req.body as { done?: unknown } | undefined)?.done !== false
    return res.status(200).json(await setLessonDone(ctx, String(req.query.slug || '').toLowerCase(), String(req.query.lessonId || ''), done))
  } catch (e) { return academyFail(res, 'lesson', e) }
}
