// Own delivery — shared auth for the public REST API (/api/v1/delivery/*).
// API key (X-API-Key / Authorization: Bearer) or a dashboard session; the key
// needs crm:read for GET and crm:write for writes; a team member's session
// needs the delivery section; the plan needs allow_delivery.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError,
} from '@/lib/api-key-auth'
import type { JWTPayload } from '@/lib/auth'
import { apiRecordAccess } from '@/lib/governance/scope'
import { planAccess, PLAN_ERROR, type Ctx } from './server'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60_000 })

export async function v1Delivery(req: NextApiRequest, res: NextApiResponse, methods: string[]): Promise<Ctx | null> {
  if (handleCors(req, res)) return null
  if (!methods.includes(String(req.method))) { res.setHeader('Allow', methods.join(', ')); res.status(405).json({ error: 'Method not allowed' }); return null }
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/delivery' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60_000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const write = !['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase())
  const perm = write ? 'crm:write' : 'crm:read'
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (!(await apiAuthMemberCan(auth, 'delivery', String(req.method || 'GET')))) { res.status(403).json(MEMBER_FORBIDDEN_ERROR); return null }
  const access = await planAccess(auth.userId).catch(() => null)
  if (!access?.delivery) { res.status(403).json(PLAN_ERROR); return null }
  const records = await apiRecordAccess(auth).catch(() => null)
  if (!records) { res.status(500).json({ error: 'Something went wrong' }); return null }
  const actorId = auth.actualUserId || auth.createdBy || auth.userId
  const user = { userId: auth.userId, actualUserId: auth.actualUserId, email: '', role: 'user', memberRole: auth.memberRole, memberPermissions: auth.memberPermissions } as JWTPayload
  return { user, db: supabaseAdmin(), access, records, ownerId: auth.userId, actorId }
}
