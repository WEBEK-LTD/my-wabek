import type { NextApiRequest, NextApiResponse } from 'next'
import { allowMethods, fail } from '@/lib/platform-growth/http'
import { hitRateLimit } from '@/lib/middleware'
import { learnerGuard, academyFail } from '@/lib/platform-growth/academy/api'
import { submitQuiz } from '@/lib/platform-growth/academy/server'

// POST /api/platform-growth/academy/courses/<slug>/quiz — { answers: { [questionId]: optionId[] } }
// Graded on the server; the response says which answers were right (not the
// right options) and issues the reseller certificate when the path is complete.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['POST'])) return
  const ctx = await learnerGuard(req, res)
  if (!ctx) return
  if (!(await hitRateLimit(`academy-quiz:${ctx.learnerId}`, 30, 60 * 60))) return fail(res, 429, 'rate_limited', 'Too many attempts. Please wait a moment and try again.')
  const answers = (req.body as { answers?: unknown } | undefined)?.answers
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return fail(res, 400, 'invalid_answers', 'Answers are required')
  try {
    return res.status(200).json(await submitQuiz(ctx, String(req.query.slug || '').toLowerCase(), answers as Record<string, string[]>))
  } catch (e) { return academyFail(res, 'quiz', e) }
}
