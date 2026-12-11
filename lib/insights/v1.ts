// Public REST API of CRM insights & B2B (pages/api/v1/crm/{companies,objects,branches,insights}).
// Same auth as /api/v1/crm (lib/crm/api-v1.ts): API key (X-API-Key or Bearer),
// per-IP + per-key limits, plan API access, key scopes crm:read / crm:write,
// team members keep their section level — plus the plan feature of the area.
import type { NextApiRequest, NextApiResponse } from 'next'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan,
  PLAN_NO_API_ERROR, permissionDeniedError, MEMBER_FORBIDDEN_ERROR, type ApiKeyAuth,
} from '@/lib/api-key-auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getIbPlan, PLAN_FEATURE_ERROR, type IbPlan, type IbPlanFeature } from './plan'
import { ibDbError } from './server'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })
const KEY_LIMIT = { maxRequests: 100, windowMs: 60 * 1000 }

export interface IbApiCtx { ownerId: string; actorId: string | null; auth: ApiKeyAuth; body: Record<string, unknown>; plan: IbPlan; db: ReturnType<typeof supabaseAdmin> }

export function withIbApi(area: 'insights' | 'b2b', feature: IbPlanFeature | IbPlanFeature[], methods: string[], fn: (req: NextApiRequest, res: NextApiResponse, ctx: IbApiCtx) => Promise<unknown>) {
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
    if (!(await apiAuthMemberCan(auth, area, String(req.method || 'GET')))) {
      return res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' })
    }
    let plan: IbPlan
    try { plan = await getIbPlan(auth.userId) } catch { return res.status(503).json({ error: 'Service unavailable', code: 'plan_unavailable' }) }
    const features = Array.isArray(feature) ? feature : [feature]
    if (!features.some(f => plan.features[f])) return res.status(403).json(PLAN_FEATURE_ERROR(features[0]))
    let body: Record<string, unknown> = {}
    if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) body = req.body as Record<string, unknown>
    else if (typeof req.body === 'string') { try { const b = JSON.parse(req.body); if (b && typeof b === 'object') body = b } catch { /* empty */ } }
    try {
      await fn(req, res, { ownerId: auth.userId, actorId: auth.actualUserId || null, auth, body, plan, db: supabaseAdmin() })
    } catch (err) {
      ibDbError(res, err, `v1 ${req.url?.split('?')[0]}`)
    }
  }
}

export function publicCompany(c: Record<string, unknown>) {
  return {
    id: c.id, name: c.name, domain: c.domain ?? null, website: c.website ?? null, industry: c.industry ?? null, size: c.size ?? null,
    phone: c.phone ?? null, address: c.address || {}, owner_id: c.owner_id ?? null, tags: c.tags || [], notes: c.notes ?? null,
    contacts_count: c.contacts_count, deals_count: c.deals_count, created_at: c.created_at, updated_at: c.updated_at,
  }
}

export function publicRecord(r: Record<string, unknown>) {
  return {
    id: r.id, title: r.title, values: r.values || {}, contact_id: r.contact_id ?? null, company_id: r.company_id ?? null, deal_id: r.deal_id ?? null,
    external_id: r.external_id ?? null, created_at: r.created_at, updated_at: r.updated_at,
  }
}
