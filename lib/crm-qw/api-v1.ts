// Public REST API (/api/v1/orders, /api/v1/attribution): same API-key auth,
// limits and plan check as the other /api/v1 actions.
import type { NextApiRequest, NextApiResponse } from 'next'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, permissionDeniedError, PLAN_NO_API_ERROR, MEMBER_FORBIDDEN_ERROR,
  type ApiKeyAuth, type ApiKeyPermission,
} from '@/lib/api-key-auth'
import { effectivePermissions, levelAllows, type PermGroup } from '@/lib/team-permissions'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })

export async function v1Auth(req: NextApiRequest, res: NextApiResponse, perm: ApiKeyPermission, group: PermGroup): Promise<ApiKeyAuth | null> {
  if (handleCors(req, res)) return null
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: req.url?.split('?')[0] || '/api/v1' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60 * 1000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (auth.via === 'jwt' && auth.actualUserId && auth.memberRole !== 'admin') {
    const perms = auth.memberPermissions || effectivePermissions(auth.memberRole || 'viewer', null)
    const need = ['GET', 'HEAD'].includes(String(req.method)) ? 'view' : 'edit'
    if (!levelAllows(perms[group], need)) { res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' }); return null }
  }
  return auth
}

export function v1Body(req: NextApiRequest): Record<string, unknown> {
  let body: unknown = req.body
  if (typeof body === 'string') { try { body = JSON.parse(body) } catch { body = {} } }
  return body && typeof body === 'object' ? body as Record<string, unknown> : {}
}

/** Public shape of an order. */
export function publicOrder(o: Record<string, any>) { // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    id: o.id, source: o.source, external_id: o.external_id, order_number: o.order_number,
    customer_name: o.customer_name, phone: o.phone, currency: o.currency, total: Number(o.total),
    items: o.items, payment_method: o.payment_method, payment_status: o.payment_status, paid_at: o.paid_at,
    status: o.status, status_reason: o.status_reason || (o.status === 'failed' ? o.send_error || null : null), rescheduled_to: o.rescheduled_to, reply_text: o.reply_text,
    risk_score: o.risk_score, risk_reasons: o.risk_reasons,
    sent_at: o.sent_at, replied_at: o.replied_at, store_sync_status: o.store_sync_status,
    created_at: o.created_at, updated_at: o.updated_at,
  }
}
