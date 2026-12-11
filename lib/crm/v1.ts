// Auth preamble of the public CRM API (/api/v1/crm/*): same as /api/v1 —
// per-IP limit, API key (or a dashboard session), per-key limit, plan API
// access — plus the key permission (contacts:read / contacts:write), the
// CRM team section for session calls, and the plan's CRM feature.
import type { NextApiRequest, NextApiResponse } from 'next'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiAuthMemberCan, apiKeyHasPermission, apiPlanAllowed,
  MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError, type ApiKeyAuth,
} from '@/lib/api-key-auth'
import { supabaseAdmin } from '@/lib/supabase'
import { crmPlanFor, type DB } from './server'
import type { CrmPlanFeatures } from './contacts-plan'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })
const KEY_LIMIT = { maxRequests: 100, windowMs: 60 * 1000 }

export interface V1Ctx { ownerId: string; actorId: string | null; plan: CrmPlanFeatures; db: DB; auth: ApiKeyAuth }

export async function v1Crm(req: NextApiRequest, res: NextApiResponse, methods: string[]): Promise<V1Ctx | null> {
  if (handleCors(req, res)) return null
  if (!methods.includes(String(req.method))) { res.status(405).json({ error: 'Method not allowed' }); return null }
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/crm' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, KEY_LIMIT))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const write = !['GET', 'HEAD'].includes(String(req.method))
  const perm = write ? 'contacts:write' : 'contacts:read'
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (!(await apiAuthMemberCan(auth, 'crm', String(req.method)))) {
    res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' }); return null
  }
  let plan: CrmPlanFeatures
  try { plan = await crmPlanFor(auth.userId) } catch { res.status(503).json({ error: 'Service unavailable' }); return null }
  if (!plan.allow_crm_customers) {
    res.status(403).json({ error: 'Your plan does not include the CRM. Upgrade to use it.', code: 'plan_feature', feature: 'allow_crm_customers', upgrade_required: true })
    return null
  }
  if (req.body && typeof req.body === 'string') { try { req.body = JSON.parse(req.body) } catch { req.body = {} } }
  return { ownerId: auth.userId, actorId: auth.via === 'jwt' ? auth.actualUserId || auth.userId : null, plan, db: supabaseAdmin(), auth }
}

/** Public shape of a contact in the CRM API. */
export function publicContact(c: Record<string, unknown>) {
  return {
    id: c.id, phone: c.phone, name: c.name ?? null, email: c.email ?? null, tags: c.tags || [],
    lifecycle_stage: c.lifecycle_stage || 'lead', lifecycle_changed_at: c.lifecycle_changed_at ?? null,
    source: c.source ?? null, source_detail: c.source_detail ?? null,
    lead_score: c.lead_score ?? 0, lead_score_updated_at: c.lead_score_updated_at ?? null,
    owner_id: c.owner_id ?? null, fields: c.variables || {},
    opted_out: !!c.opted_out, is_blocked: !!c.is_blocked, created_at: c.created_at, updated_at: c.updated_at ?? null,
  }
}

export function publicTask(t: Record<string, unknown>) {
  return {
    id: t.id, title: t.title, description: t.description ?? null, status: t.status, priority: t.priority,
    due_at: t.due_at ?? null, remind_at: t.remind_at ?? null, assignee_id: t.assignee_id ?? null,
    contact_id: t.contact_id ?? null, deal_id: t.deal_id ?? null, conversation_id: t.conversation_id ?? null,
    completed_at: t.completed_at ?? null, created_at: t.created_at, updated_at: t.updated_at ?? null,
  }
}
