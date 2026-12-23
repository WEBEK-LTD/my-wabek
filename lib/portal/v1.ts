// Customer portal — shared auth for the public REST API (/api/v1/portal/*).
// API key (X-API-Key / Authorization: Bearer) or a dashboard session; the key
// needs contacts:read for GET and contacts:write for writes; team members need
// the "Customer portal and Chrome extension" section; the plan needs allow_customer_portal.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError,
} from '@/lib/api-key-auth'
import { portalPlan, type DB } from './server'
import type { ApiKeyAuth } from '@/lib/api-key-auth'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60_000 })

export async function v1Auth(req: NextApiRequest, res: NextApiResponse): Promise<{ db: DB; userId: string; auth: ApiKeyAuth } | null> {
  if (handleCors(req, res)) return null
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/portal' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60_000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const write = !['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase())
  const perm = write ? 'contacts:write' : 'contacts:read'
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (!(await apiAuthMemberCan(auth, 'portal', String(req.method || 'GET')))) { res.status(403).json(MEMBER_FORBIDDEN_ERROR); return null }
  const plan = await portalPlan(auth.userId).catch(() => null)
  if (!plan?.allowed) { res.status(403).json({ error: 'Your plan does not include the customer portal', code: 'plan_feature', feature: 'allow_customer_portal', upgrade_required: true }); return null }
  return { db: supabaseAdmin(), userId: auth.userId, auth }
}
