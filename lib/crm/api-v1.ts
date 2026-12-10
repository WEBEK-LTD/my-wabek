// Public REST API for the CRM (pages/api/v1/crm/*). Server-side only.
// Same auth as /api/v1 (lib/api-key-auth.ts): `X-API-Key` or `Authorization:
// Bearer <key>`; per-IP + per-key rate limits; key scopes crm:read / crm:write
// (keys with no scopes = full access); plan: allow_crm + allow_crm_api (Pro+).
// Team members calling with their dashboard session keep their CRM level.
import type { NextApiRequest, NextApiResponse } from 'next'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan,
  PLAN_NO_API_ERROR, permissionDeniedError, MEMBER_FORBIDDEN_ERROR, type ApiKeyAuth,
} from '@/lib/api-key-auth'
import { assertCrmEnabled, sendCrmError } from './deals'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })
const KEY_LIMIT = { maxRequests: 100, windowMs: 60 * 1000 }

export interface CrmApiCtx { ownerId: string; actorId: string | null; auth: ApiKeyAuth; body: Record<string, unknown> }

export function withCrmApi(methods: string[], fn: (req: NextApiRequest, res: NextApiResponse, ctx: CrmApiCtx) => Promise<unknown>) {
  return async function handler(req: NextApiRequest, res: NextApiResponse) {
    if (handleCors(req, res)) return
    if (!methods.includes(String(req.method))) {
      res.setHeader('Allow', methods.join(', '))
      return res.status(405).json({ error: 'Method not allowed', code: 'method_not_allowed' })
    }
    if (!(await ipLimiter(req, res))) return
    const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/crm' })
    if (!auth) return res.status(401).json({ error: 'Invalid API key', code: 'unauthorized' })
    if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, KEY_LIMIT))) return
    if (!(await apiPlanAllowed(auth))) return res.status(403).json(PLAN_NO_API_ERROR)
    const write = !['GET', 'HEAD'].includes(String(req.method))
    const scope = write ? 'crm:write' : 'crm:read'
    if (!apiKeyHasPermission(auth, scope)) return res.status(403).json(permissionDeniedError(scope))
    if (!(await apiAuthMemberCan(auth, 'crm', String(req.method || 'GET')))) {
      return res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' })
    }
    let body: Record<string, unknown> = {}
    if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) body = req.body as Record<string, unknown>
    else if (typeof req.body === 'string') { try { const b = JSON.parse(req.body); if (b && typeof b === 'object') body = b } catch { /* empty */ } }
    try {
      await assertCrmEnabled(auth.userId, { api: true })
      await fn(req, res, { ownerId: auth.userId, actorId: auth.actualUserId || null, auth, body })
    } catch (err) {
      sendCrmError(res, err)
    }
  }
}
