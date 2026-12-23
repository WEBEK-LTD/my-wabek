// Auth preamble of the public automation API (/api/v1/automation/*): per-IP
// limit, API key (or a dashboard session), per-key limit, plan API access,
// key permission (contacts:read / contacts:write), the CRM automation team
// section for session calls, and the plan's follow-up sequences.
import type { NextApiRequest, NextApiResponse } from 'next'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiAuthMemberCan, apiKeyHasPermission, apiPlanAllowed,
  MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError, type ApiKeyAuth,
} from '@/lib/api-key-auth'
import { supabaseAdmin } from '@/lib/supabase'
import { automationPlanFor, type DB } from './server'
import type { AutomationPlan } from './plan-fields'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60_000 })

export interface V1AutoCtx { auth: ApiKeyAuth; ownerId: string; actorId: string | null; plan: AutomationPlan; db: DB }

export async function v1Automation(req: NextApiRequest, res: NextApiResponse, methods: string[]): Promise<V1AutoCtx | null> {
  if (handleCors(req, res)) return null
  if (!methods.includes(String(req.method))) { res.status(405).json({ error: 'Method not allowed' }); return null }
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/automation' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60_000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const write = !['GET', 'HEAD'].includes(String(req.method))
  const perm = write ? 'contacts:write' : 'contacts:read'
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (!(await apiAuthMemberCan(auth, 'crm_automation', String(req.method)))) {
    res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' }); return null
  }
  let plan: AutomationPlan
  try { plan = await automationPlanFor(auth.userId) } catch { res.status(503).json({ error: 'Service unavailable' }); return null }
  if (!plan.allow_sequences) {
    res.status(403).json({ error: 'Your plan does not include follow-up sequences. Upgrade to use them.', code: 'plan_feature', feature: 'allow_sequences', upgrade_required: true })
    return null
  }
  if (req.body && typeof req.body === 'string') { try { req.body = JSON.parse(req.body) } catch { req.body = {} } }
  return { auth, ownerId: auth.userId, actorId: auth.via === 'jwt' ? auth.actualUserId || auth.userId : null, plan, db: supabaseAdmin() }
}
