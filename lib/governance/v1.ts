// Public REST API access for governance (/api/v1/governance/*): API key (or
// dashboard session) → per-IP + per-key limits → API plan → key permission →
// team member "governance" level → the feature's plan flag.
//   consent: reads contacts:read, writes contacts:write
//   audit:   crm:read — and only the owner's keys (a key created by a team
//            member cannot read the account's audit trail)
import type { NextApiRequest, NextApiResponse } from 'next'
import { handleCors, rateLimitAsync, rateLimitByKey } from '../middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, permissionDeniedError, PLAN_NO_API_ERROR, MEMBER_FORBIDDEN_ERROR,
  type ApiKeyAuth, type ApiKeyPermission,
} from '../api-key-auth'
import { effectivePermissions, levelAllows } from '../team-permissions'
import { govPlanOf } from './audit'
import { planFeatureError } from './server'
import type { GovPlan } from './settings'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })
const KEY_LIMIT = { maxRequests: 100, windowMs: 60 * 1000 }

export interface GovApiCaller { auth: ApiKeyAuth; ownerId: string; actorId: string | null }

export async function requireGovApi(
  req: NextApiRequest, res: NextApiResponse,
  opts: { feature: Exclude<keyof GovPlan, 'max_linked_workspaces'>; read: ApiKeyPermission; write?: ApiKeyPermission; ownerKeysOnly?: boolean; methods: string[] },
): Promise<GovApiCaller | null> {
  if (handleCors(req, res)) return null
  if (!opts.methods.includes(String(req.method))) { res.status(405).json({ error: 'Method not allowed' }); return null }
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/governance' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key', code: 'unauthorized' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, KEY_LIMIT))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const write = !['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase())
  const perm = write ? (opts.write || opts.read) : opts.read
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (opts.ownerKeysOnly && auth.via === 'api_key' && auth.createdBy && auth.createdBy !== auth.userId) {
    res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, error: 'Only API keys created by the account owner can do this' }); return null
  }
  if (auth.actualUserId && auth.memberRole !== 'admin') {
    const perms = auth.memberPermissions || effectivePermissions(auth.memberRole || 'viewer', null)
    if (!levelAllows(perms.governance, write ? 'edit' : 'view')) { res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' }); return null }
  }
  if (!(await govPlanOf(auth.userId))[opts.feature]) { res.status(403).json(planFeatureError(opts.feature)); return null }
  if (req.body && typeof req.body === 'string') { try { req.body = JSON.parse(req.body) } catch { req.body = {} } }
  return { auth, ownerId: auth.userId, actorId: auth.actualUserId || auth.createdBy || null }
}
