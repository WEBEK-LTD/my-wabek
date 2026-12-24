// CRM scheduling — shared auth for the public REST API (/api/v1/appointments/*).
// API key (X-API-Key / Authorization: Bearer) or a dashboard session; the key
// needs contacts:read for GET and contacts:write for writes (bookings create
// contacts); the plan needs allow_appointments.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError, type ApiKeyAuth,
} from '@/lib/api-key-auth'
import { planAccess, type Access, type DB } from './server'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60_000 })

export async function v1Auth(req: NextApiRequest, res: NextApiResponse): Promise<{ db: DB; auth: ApiKeyAuth; userId: string; access: Access } | null> {
  if (handleCors(req, res)) return null
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/appointments' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60_000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const write = !['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase())
  const perm = write ? 'contacts:write' : 'contacts:read'
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (!(await apiAuthMemberCan(auth, 'appointments', String(req.method || 'GET')))) { res.status(403).json(MEMBER_FORBIDDEN_ERROR); return null }
  const access = await planAccess(auth.userId).catch(() => null)
  if (!access?.appointments) { res.status(403).json({ error: 'Your plan does not include appointments', code: 'plan_feature', feature: 'allow_appointments', upgrade_required: true }); return null }
  return { db: supabaseAdmin(), auth, userId: auth.userId, access }
}
