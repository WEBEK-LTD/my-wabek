// GET  /api/v1/commerce/orders?status=&phone=&from=&to=&page=&limit=
// POST /api/v1/commerce/orders   create an order (or upsert a store order with source + external_id)
// Docs: /docs/api/commerce
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { v1Commerce, publicOrder } from '@/lib/commerce/v1'
import { createOrder, findExternalOrder, upsertExternalOrder, sendOrderSummary, getOrder } from '@/lib/commerce/orders'
import { orderLimitReached, ORDER_LIMIT_ERROR } from '@/lib/commerce/access'
import { ORDER_STATUSES, SOURCE_RE } from '@/lib/commerce/constants'
import { approvalHold } from '@/lib/commerce/status'
import { body as readBody, page, q, isUuid, sendError } from '@/lib/commerce/api'
import { apiRecordAccess, applyAccess } from '@/lib/governance/scope'
import { refuseParams } from '@/lib/api-params'
import { accountTz } from '@/lib/reports/server'
import { addDays, startOfDayUtc } from '@/lib/reports/core/dates'
import { phoneVariants } from '@/lib/wa-smart-send'
import { auditNewOrder } from '@/lib/commerce/audit'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'OPTIONS') return res.status(405).json({ error: 'Method not allowed' })
  const c = await v1Commerce(req, res, { write: req.method === 'POST' })
  if (!c) return
  const db = supabaseAdmin()
  try {
    const access = await apiRecordAccess(c.auth)
    if (req.method === 'GET') {
      if (refuseParams(res, req.query, { status: ORDER_STATUSES, phone: 'phone', from: 'date', to: 'date' })) return
      const pg = page(req, 50)
      let query = applyAccess(db.from('commerce_orders').select('*', { count: 'exact' }).eq('user_id', c.userId), access, 'order')
      if ((ORDER_STATUSES as readonly string[]).includes(q(req, 'status'))) query = query.eq('status', q(req, 'status'))
      const phone = q(req, 'phone').replace(/\D/g, '')
      if (phone.length >= 7) query = query.in('customer_phone', phoneVariants(phone))
      // Days of the account's own time zone, as in the reports.
      const from = q(req, 'from'), to = q(req, 'to')
      const tz = from || to ? await accountTz(db, c.userId) : 'UTC'
      if (from) query = query.gte('created_at', startOfDayUtc(from, tz))
      if (to) query = query.lt('created_at', startOfDayUtc(addDays(to, 1), tz))
      const { data, count, error } = await query.order('created_at', { ascending: false }).range(pg.from, pg.to)
      if (error) throw error
      return res.status(200).json({ orders: (data || []).map(o => publicOrder(o)), total: count || 0, page: pg.page, limit: pg.limit })
    }

    const b = readBody(req)
    const items = Array.isArray(b.items) ? b.items : []
    const overLimit = async () => {
      if (!(await orderLimitReached(c.userId, c.access))) return false
      res.status(403).json(ORDER_LIMIT_ERROR(c.access.maxOrdersMonth))
      return true
    }
    // Store orders (connectors): idempotent on source + external_id.
    if (b.external_id) {
      const source = String(b.source || '').toLowerCase()
      if (!SOURCE_RE.test(source) || ['manual', 'chat', 'api'].includes(source)) return res.status(400).json({ error: 'source required with external_id (your store name, e.g. "salla")', code: 'invalid_source' })
      // The plan's limit is for new orders: one that is already here can always be updated.
      if (!(await findExternalOrder(c.userId, source, String(b.external_id).slice(0, 200))) && await overLimit()) return
      const r = await upsertExternalOrder(c.userId, source, {
        external_id: String(b.external_id), customer_phone: String(b.customer_phone || ''), customer_name: b.customer_name || null,
        currency: b.currency, status: b.status, payment_status: b.payment_status, delivery_fee: b.delivery_fee, discount_total: b.discount_total,
        address: b.address || null, notes: b.notes || null,
        items: items.map((i: any) => ({ external_product_id: i.external_product_id ? String(i.external_product_id) : undefined, name: String(i.name || ''), sku: i.sku || null, unit_price: Number(i.unit_price) || 0, quantity: Number(i.quantity) || 1 })),
      }, { notify: b.notify === true, actorId: access.memberId })
      const full = await getOrder(db, c.userId, r.order.id)
      return res.status(r.created ? 201 : 200).json({ order: publicOrder(r.order, full?.items), created: r.created, warnings: r.warnings })
    }
    if (await overLimit()) return
    // Catalog items by product id, SKU or external id.
    const skus = items.filter((i: any) => !i.product_id && (i.sku || i.external_id)).map((i: any) => String(i.sku || i.external_id))
    const bySku = new Map<string, string>()
    if (skus.length) {
      const [{ data: s1 }, { data: s2 }] = await Promise.all([
        db.from('commerce_products').select('id, sku').eq('user_id', c.userId).in('sku', skus),
        db.from('commerce_products').select('id, external_id').eq('user_id', c.userId).in('external_id', skus),
      ])
      for (const p of s1 || []) bySku.set(String(p.sku), String(p.id))
      for (const p of s2 || []) if (!bySku.has(String(p.external_id))) bySku.set(String(p.external_id), String(p.id))
    }
    const mapped = items.map((i: any) => {
      const pid = isUuid(i.product_id) ? i.product_id : bySku.get(String(i.sku || i.external_id || ''))
      return pid ? { product_id: pid, quantity: i.quantity } : { name: i.name, unit_price: i.unit_price, quantity: i.quantity, sku: i.sku || null }
    })
    const r = await createOrder({
      userId: c.userId, actorId: access.memberId || c.actorId, customerPhone: String(b.customer_phone || ''), customerName: b.customer_name || null,
      language: b.language, items: mapped, currency: b.currency, discountPct: b.discount_pct, notes: b.notes || null,
      address: b.address && typeof b.address === 'object' ? b.address : null, deliveryFee: b.delivery_fee ?? null,
      source: 'api', priceListsAllowed: c.access.priceLists, canApprove: false, awaitAddress: b.ask_location === true,
    })
    await auditNewOrder(req, { userId: c.userId, actualUserId: access.memberId || undefined, email: '' }, r.order)
    const hold = approvalHold(r.order)
    if (hold) r.warnings.push(hold)
    else if (b.send_summary === true) await sendOrderSummary(c.userId, r.order.id)
    return res.status(201).json({ order: publicOrder(r.order, r.items), warnings: r.warnings })
  } catch (e) { return sendError(res, e, 'v1 orders') }
}
