// Auth for the Zapier / Make endpoints of the public REST API (/api/v1/hooks/*).
// Same rules as lib/growth/v1.ts: X-API-Key (or a dashboard session), per-IP
// then per-key rate limits, the API plan gate, the key's permission, the team
// member's section ('integrations'), then the plan feature allow_zapier_make.
import type { NextApiRequest, NextApiResponse } from 'next'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, permissionDeniedError,
  PLAN_NO_API_ERROR, MEMBER_FORBIDDEN_ERROR, type ApiKeyAuth, type ApiKeyPermission,
} from '@/lib/api-key-auth'
import { getChPlan, PLAN_FEATURE_ERROR } from '@/lib/channels/plan'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })
const KEY_LIMIT = { maxRequests: 100, windowMs: 60 * 1000 }

export async function v1Hooks(req: NextApiRequest, res: NextApiResponse, opts: { permission: ApiKeyPermission; methods: string[] }): Promise<{ auth: ApiKeyAuth; body: Record<string, unknown> } | null> {
  if (handleCors(req, res)) return null
  if (!opts.methods.includes(String(req.method))) { res.status(405).json({ error: 'Method not allowed' }); return null }
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: req.url?.split('?')[0] })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, KEY_LIMIT))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  if (!apiKeyHasPermission(auth, opts.permission)) { res.status(403).json(permissionDeniedError(opts.permission)); return null }
  if (!(await apiAuthMemberCan(auth, 'integrations', String(req.method || 'GET')))) { res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' }); return null }
  try {
    const plan = await getChPlan(auth.userId)
    if (!plan.features.allow_zapier_make) { res.status(403).json(PLAN_FEATURE_ERROR('allow_zapier_make')); return null }
  } catch {
    res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' }); return null
  }
  let body: Record<string, unknown> = req.body as Record<string, unknown>
  if (typeof body === 'string') { try { body = JSON.parse(body) } catch { body = {} } }
  if (!body || typeof body !== 'object') body = {}
  return { auth, body }
}
