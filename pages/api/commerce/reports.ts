// GET /api/commerce/reports?from=YYYY-MM-DD&to=YYYY-MM-DD
// Sales per currency (as ordered) and converted to the base currency at each
// order's stored exchange rate; VAT collected; orders per status and per day;
// top products; payment methods. Cancelled / returned orders are excluded from sales.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce } from '@/lib/commerce/access'
import { getCommerceSettings } from '@/lib/commerce/settings'
import { roundMoney, toNumber, toBase } from '@/lib/commerce/money'
import { isoDay, parseDay } from '@/lib/commerce/schedule'
import { allow, q, sendError } from '@/lib/commerce/api'
import { applyAccess, recordAccess } from '@/lib/governance/scope'
import { selectAll } from '@/lib/reports/server'

export const config = { maxDuration: 26 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const db = supabaseAdmin()
  try {
    const s = await getCommerceSettings(c.ownerId, db)
    const to = parseDay(q(req, 'to')) ? q(req, 'to') : isoDay(new Date())
    const from = parseDay(q(req, 'from')) ? q(req, 'from') : isoDay(new Date(Date.now() - 29 * 86400000))
    const orders = await selectAll(applyAccess(db.from('commerce_orders')
      .select('id, status, payment_method, currency, base_currency, exchange_rate, discount_total, vat_total, delivery_fee, total, amount_paid, created_at, source')
      .eq('user_id', c.ownerId).gte('created_at', `${from}T00:00:00Z`).lte('created_at', `${to}T23:59:59Z`), await recordAccess(c.user), 'order').order('created_at').order('id'), 200000)

    const base = s.base_currency
    const byCurrency: Record<string, { orders: number; sales: number; vat: number; delivery: number; discounts: number; paid: number }> = {}
    const byStatus: Record<string, number> = {}
    const byMethod: Record<string, number> = {}
    const bySource: Record<string, number> = {}
    const daily: Record<string, { orders: number; sales_base: number }> = {}
    let salesBase = 0, vatBase = 0, paidBase = 0, unconverted = 0, count = 0
    for (let d = parseDay(from)!; isoDay(d) <= to; d = new Date(d.getTime() + 86400000)) daily[isoDay(d)] = { orders: 0, sales_base: 0 }

    for (const o of orders) {
      byStatus[o.status] = (byStatus[o.status] || 0) + 1
      if (o.status === 'cancelled' || o.status === 'returned') continue
      count++
      const cur = byCurrency[o.currency] ||= { orders: 0, sales: 0, vat: 0, delivery: 0, discounts: 0, paid: 0 }
      cur.orders++; cur.sales += toNumber(o.total); cur.vat += toNumber(o.vat_total); cur.delivery += toNumber(o.delivery_fee); cur.discounts += toNumber(o.discount_total); cur.paid += toNumber(o.amount_paid)
      if (o.payment_method) byMethod[o.payment_method] = (byMethod[o.payment_method] || 0) + 1
      bySource[o.source] = (bySource[o.source] || 0) + 1
      // Stored rate at order time; orders in another base currency or without a rate are not converted.
      const rate = toNumber(o.exchange_rate)
      const day = String(o.created_at).slice(0, 10)
      if (daily[day]) daily[day].orders++
      if (o.base_currency === base && rate > 0) {
        const sale = toBase(toNumber(o.total), rate, base)
        salesBase += sale; vatBase += toBase(toNumber(o.vat_total), rate, base); paidBase += toBase(toNumber(o.amount_paid), rate, base)
        if (daily[day]) daily[day].sales_base += sale
      } else unconverted++
    }
    for (const [cur, v] of Object.entries(byCurrency)) for (const k of ['sales', 'vat', 'delivery', 'discounts', 'paid'] as const) v[k] = roundMoney(v[k], cur)

    // Top products (by quantity) over the same orders.
    const ids = orders.filter(o => o.status !== 'cancelled' && o.status !== 'returned').map(o => o.id)
    const top: Record<string, { name: string; quantity: number; orders: number }> = {}
    const chunks = Array.from({ length: Math.ceil(ids.length / 200) }, (_, i) => ids.slice(i * 200, (i + 1) * 200))
    for (let i = 0; i < chunks.length; i += 8) {
      const items = await Promise.all(chunks.slice(i, i + 8).map(part => selectAll(db.from('commerce_order_items').select('product_id, name, quantity').in('order_id', part).order('id'))))
      for (const it of items.flat()) {
        const key = it.product_id || `name:${it.name}`
        const t = top[key] ||= { name: it.name, quantity: 0, orders: 0 }
        t.quantity += it.quantity; t.orders++
      }
    }
    const topProducts = Object.entries(top).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.quantity - a.quantity).slice(0, 10)

    return res.status(200).json({
      from, to, base_currency: base, orders: count,
      sales_base: roundMoney(salesBase, base), vat_base: roundMoney(vatBase, base), paid_base: roundMoney(paidBase, base),
      average_base: count - unconverted > 0 ? roundMoney(salesBase / (count - unconverted), base) : 0,
      unconverted, by_currency: byCurrency, by_status: byStatus, by_method: byMethod, by_source: bySource,
      daily: Object.entries(daily).map(([date, v]) => ({ date, orders: v.orders, sales_base: roundMoney(v.sales_base, base) })),
      top_products: topProducts,
    })
  } catch (e) { return sendError(res, e, 'reports') }
}
