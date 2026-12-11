// Industry templates — auth for the public REST API (/api/v1/templates/*).
// API key (X-API-Key / Authorization: Bearer) or a dashboard session. GET needs
// contacts:read, apply / uninstall contacts:write; team members (dashboard
// session) need the owner or admin role for writes; the plan needs
// allow_industry_templates.
import type { NextApiRequest, NextApiResponse } from 'next'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError,
} from '@/lib/api-key-auth'
import { getOnboardingPlan, PLAN_FEATURE_ERROR } from './plan'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60_000 })

export async function v1TemplatesAuth(req: NextApiRequest, res: NextApiResponse): Promise<{ userId: string; actorId: string } | null> {
  if (handleCors(req, res)) return null
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/templates' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60_000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const write = !['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase())
  const perm = write ? 'contacts:write' : 'contacts:read'
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (!(await apiAuthMemberCan(auth, 'onboarding', String(req.method || 'GET')))) { res.status(403).json(MEMBER_FORBIDDEN_ERROR); return null }
  try {
    const plan = await getOnboardingPlan(auth.userId)
    if (!plan.features.allow_industry_templates) { res.status(403).json(PLAN_FEATURE_ERROR('allow_industry_templates')); return null }
  } catch {
    res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' }); return null
  }
  return { userId: auth.userId, actorId: auth.actualUserId || auth.userId }
}
