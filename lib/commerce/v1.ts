// Shared guard of the public commerce API (/api/v1/commerce/*).
//
// Auth like /api/v1: `X-API-Key: <key>` or `Authorization: Bearer <key | session JWT>`.
// Key permissions: reads need `contacts:read`, writes `contacts:write` (orders
// carry customer data). Plan: API access (allow_api_access) and commerce
// (allow_commerce). Team members calling with their session need the commerce
// section. Limits: 300 requests/min per IP before auth, 100/min per key.
import type { NextApiRequest, NextApiResponse } from 'next'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan,
  PLAN_NO_API_ERROR, permissionDeniedError, MEMBER_FORBIDDEN_ERROR, type ApiKeyAuth,
} from '@/lib/api-key-auth'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import { getCommerceAccess, UPGRADE_ERROR, type CommerceAccess } from './access'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })

export async function v1Commerce(req: NextApiRequest, res: NextApiResponse, opts: { write: boolean }): Promise<{ auth: ApiKeyAuth; access: CommerceAccess; userId: string; actorId: string } | null> {
  if (handleCors(req, res)) return null
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/commerce' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60 * 1000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const perm = opts.write ? 'contacts:write' : 'contacts:read'
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (!(await apiAuthMemberCan(auth, 'commerce', opts.write ? 'POST' : 'GET'))) { res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' }); return null }
  const access = await getCommerceAccess(auth.userId)
  if (!access.commerce) { res.status(403).json(UPGRADE_ERROR); return null }
  return { auth, access, userId: auth.userId, actorId: auth.actualUserId || auth.userId }
}

/** Order as returned by the public API (no internal columns). */
export function publicOrder(o: Record<string, any>, items?: Record<string, any>[]) {
  return {
    id: o.id, number: o.number, status: o.status, payment_status: o.payment_status, approval_status: o.approval_status, payment_method: o.payment_method,
    payment_reference: o.payment_reference, customer: { phone: o.customer_phone, name: o.customer_name, contact_id: o.contact_id },
    currency: o.currency, exchange_rate: Number(o.exchange_rate), base_currency: o.base_currency,
    subtotal: Number(o.subtotal), discount_pct: Number(o.discount_pct), discount_total: Number(o.discount_total),
    vat_rate: Number(o.vat_rate), prices_include_vat: o.prices_include_vat, vat_total: Number(o.vat_total),
    delivery_fee: Number(o.delivery_fee), total: Number(o.total), amount_paid: Number(o.amount_paid),
    address: o.address || null, notes: o.notes || null, source: o.source, external_source: o.external_source, external_id: o.external_id,
    created_at: o.created_at, updated_at: o.updated_at,
    ...(items ? { items: items.map(i => ({ product_id: i.product_id, name: i.name, sku: i.sku, unit_price: Number(i.unit_price), quantity: i.quantity, line_total: Number(i.line_total) })) } : {}),
  }
}

export function publicProduct(p: Record<string, any>) {
  return {
    id: p.id, source: p.external_source, external_id: p.external_id, sku: p.sku, name: p.name, description: p.description, category: p.category,
    image_url: p.image_url, product_url: p.product_url, price: Number(p.price), compare_at_price: p.compare_at_price === null ? null : Number(p.compare_at_price),
    currency: p.currency, vat_rate: p.vat_rate === null ? null : Number(p.vat_rate), track_inventory: p.track_inventory, stock_qty: p.stock_qty,
    is_active: p.is_active, meta_retailer_id: p.meta_retailer_id, updated_at: p.updated_at,
  }
}
