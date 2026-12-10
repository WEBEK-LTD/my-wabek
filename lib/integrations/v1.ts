// Shared auth for /api/v1/integrations/* (public REST API, API-key auth like /api/v1).
import type { NextApiRequest, NextApiResponse } from 'next'
import { handleCors, rateLimitAsync, rateLimitByKey } from '../middleware'
import {
  authenticateApiKey, apiAuthMemberCan, apiKeyHasPermission, apiPlanAllowed, MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR,
  permissionDeniedError, type ApiKeyAuth, type ApiKeyPermission,
} from '../api-key-auth'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })

/**
 * API key (X-API-Key / Bearer) or dashboard session, the plan's API access,
 * the key's permission and — for team members on a session — their role on
 * the "connectors" section. Answers the error itself and returns null.
 */
export async function v1Auth(req: NextApiRequest, res: NextApiResponse, perm: ApiKeyPermission): Promise<ApiKeyAuth | null> {
  if (handleCors(req, res)) return null
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/integrations' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key', code: 'unauthorized' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60 * 1000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (!(await apiAuthMemberCan(auth, 'connectors', String(req.method || 'GET')))) { res.status(403).json(MEMBER_FORBIDDEN_ERROR); return null }
  return auth
}

export function pageParams(req: NextApiRequest): { limit: number; page: number } {
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50))
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1)
  return { limit, page }
}
