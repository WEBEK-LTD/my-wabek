// Request helpers of the academy endpoints.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { requirePgFeature } from '@/lib/platform-growth/plan'
import { dbFail, fail } from '@/lib/platform-growth/http'
import { AcademyError, type LearnerCtx } from './server'

/** Signed-in learner (owner or team member) whose plan includes the academy. */
export async function learnerGuard(req: NextApiRequest, res: NextApiResponse): Promise<LearnerCtx | null> {
  const user = await requireAuth(req, res)
  if (!user) return null
  if (!(await requirePgFeature(res, user.userId, 'allow_academy'))) return null
  return { learnerId: user.actualUserId || user.userId, accountId: user.userId }
}

/** AcademyError → its status/code; database errors → 503 not_migrated / 500. */
export function academyFail(res: NextApiResponse, label: string, e: unknown) {
  if (e instanceof AcademyError) return fail(res, e.status, e.code, e.message)
  return dbFail(res, `academy ${label}`, e as { message?: string; code?: string })
}
