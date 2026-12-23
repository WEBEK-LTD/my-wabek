// Public REST API (/api/v1/field/...) for the field-team features:
// API key (or dashboard session) → per-IP + per-key rate limits → API plan →
// key scope (reads need crm:read, writes crm:write; full-scope keys pass) →
// team member "field_team" level → the feature's plan flag.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import { authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, permissionDeniedError, PLAN_NO_API_ERROR, MEMBER_FORBIDDEN_ERROR } from '@/lib/api-key-auth'
import { effectivePermissions, levelAllows } from '@/lib/team-permissions'
import type { JWTPayload } from '@/lib/auth'
import { fieldAccess, planFeatureError, type FieldCtx, type FieldFeature } from './server'
import { apiRecordAccess } from '@/lib/governance/scope'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })
const KEY_LIMIT = { maxRequests: 100, windowMs: 60 * 1000 }

export async function requireFieldApi(req: NextApiRequest, res: NextApiResponse, feature: FieldFeature): Promise<FieldCtx | null> {
  if (handleCors(req, res)) return null
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/field' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, KEY_LIMIT))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const write = !['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase())
  const perm = write ? 'crm:write' : 'crm:read'
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (auth.actualUserId && auth.memberRole !== 'admin') {
    const perms = auth.memberPermissions || effectivePermissions(auth.memberRole || 'viewer', null)
    if (!levelAllows(perms.field_team, write ? 'edit' : 'view')) { res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' }); return null }
  }
  let access
  try { access = await fieldAccess(auth.userId) } catch { res.status(503).json({ error: 'Service unavailable' }); return null }
  if (!access.features[feature]) { res.status(403).json(planFeatureError(feature)); return null }
  const actorId = auth.actualUserId || auth.createdBy || auth.userId
  const user = { userId: auth.userId, actualUserId: auth.actualUserId, email: '', role: 'user', memberRole: auth.memberRole, memberPermissions: auth.memberPermissions } as JWTPayload
  // API keys act for the account (manager rights) unless a team member's dashboard session calls.
  const isManager = !auth.actualUserId || auth.memberRole === 'admin'
  return { user, db: supabaseAdmin(), ownerId: auth.userId, actorId, access, isManager, records: await apiRecordAccess(auth) }
}
