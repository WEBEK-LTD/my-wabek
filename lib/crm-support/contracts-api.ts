// Public REST API auth for /api/v1/contracts (same rules as /api/v1/[action]:
// IP limit → API key / session → per-key limit → API plan → key permission →
// team section → plan flag allow_esign).
import type { NextApiRequest, NextApiResponse } from 'next'
import { handleCors, rateLimitAsync, rateLimitByKey, getUserPlanOrThrow } from '../middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, permissionDeniedError, PLAN_NO_API_ERROR, MEMBER_FORBIDDEN_ERROR,
  type ApiKeyPermission,
} from '../api-key-auth'
import { effectivePermissions, levelAllows } from '../team-permissions'
import { PLAN_FEATURE_ERROR, planAllows } from './server'
import { apiRecordAccess, type RecordAccess } from '../governance/scope'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })

/** Returns the account owner id and what the caller may see, or null after responding. */
export async function v1ContractsAuth(req: NextApiRequest, res: NextApiResponse, permission: ApiKeyPermission): Promise<{ ownerId: string; actorId: string | null; access: RecordAccess } | null> {
  if (handleCors(req, res)) return null
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60 * 1000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  if (!apiKeyHasPermission(auth, permission)) { res.status(403).json(permissionDeniedError(permission)); return null }
  if (auth.actualUserId && auth.memberRole !== 'admin') {
    const perms = auth.memberPermissions || effectivePermissions(auth.memberRole || 'viewer', null)
    const need = ['GET', 'HEAD'].includes(String(req.method)) ? 'view' : 'edit'
    if (!levelAllows(perms.support, need)) { res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' }); return null }
  }
  try {
    if (!planAllows(await getUserPlanOrThrow(auth.userId), 'allow_esign')) { res.status(403).json(PLAN_FEATURE_ERROR('allow_esign')); return null }
  } catch {
    res.status(500).json({ error: 'Could not check your plan. Try again.' })
    return null
  }
  return { ownerId: auth.userId, actorId: auth.createdBy || auth.actualUserId || null, access: await apiRecordAccess(auth) }
}
