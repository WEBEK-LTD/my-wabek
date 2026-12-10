// Public REST API (/api/v1/...) access for the CRM support features:
// API key (or dashboard session) → per-IP + per-key rate limits → API plan →
// key scope (reads need contacts:read, writes contacts:write; full-scope keys
// pass) → team member "support" level → the feature's plan flag.
import type { NextApiRequest, NextApiResponse } from 'next'
import { handleCors, rateLimitAsync, rateLimitByKey, getUserPlan } from '../middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, permissionDeniedError, PLAN_NO_API_ERROR, MEMBER_FORBIDDEN_ERROR,
  type ApiKeyAuth,
} from '../api-key-auth'
import { effectivePermissions, levelAllows } from '../team-permissions'
import { PLAN_FEATURE_ERROR, planAllows, type CrmFeature } from './server'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })
const KEY_LIMIT = { maxRequests: 100, windowMs: 60 * 1000 }

export interface CrmApiCaller { auth: ApiKeyAuth; ownerId: string; actorId: string | null; plan: Record<string, unknown> | null }

export async function requireCrmApi(req: NextApiRequest, res: NextApiResponse, feature: CrmFeature): Promise<CrmApiCaller | null> {
  if (handleCors(req, res)) return null
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, KEY_LIMIT))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const write = !['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase())
  const perm = write ? 'contacts:write' : 'contacts:read'
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (auth.actualUserId && auth.memberRole !== 'admin') {
    const perms = auth.memberPermissions || effectivePermissions(auth.memberRole || 'viewer', null)
    if (!levelAllows(perms.support, write ? 'edit' : 'view')) { res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' }); return null }
  }
  const plan = await getUserPlan(auth.userId)
  if (!planAllows(plan, feature)) { res.status(403).json(PLAN_FEATURE_ERROR(feature)); return null }
  return { auth, ownerId: auth.userId, actorId: auth.actualUserId || auth.createdBy || null, plan }
}

/** JSON body that tolerates a raw string. */
export function jsonBody(req: NextApiRequest): Record<string, unknown> {
  let b: unknown = req.body
  if (typeof b === 'string') { try { b = JSON.parse(b) } catch { b = {} } }
  return b && typeof b === 'object' ? (b as Record<string, unknown>) : {}
}
