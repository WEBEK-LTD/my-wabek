// GET  /api/commerce/orders?status=&payment=&q=&contact_id=&from=&to=&page=&limit=
// POST /api/commerce/orders   create an order (dashboard / inbox)
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce, orderLimitReached, ORDER_LIMIT_ERROR, isManager } from '@/lib/commerce/access'
import { createOrder } from '@/lib/commerce/orders'
import { ORDER_STATUSES, PAYMENT_STATUSES } from '@/lib/commerce/constants'
import { allow, body, q, page, orderSearch, isUuid, sendError } from '@/lib/commerce/api'
import { CUSTOMER_NOT_OPEN, applyAccess, hiddenLink, recordAccess } from '@/lib/governance/scope'
import { applyBranch } from '@/lib/crm-branches/scope'
import { accountTz } from '@/lib/reports/server'
import { addDays, isDay, localDay, startOfDayUtc } from '@/lib/reports/core/dates'
import { auditNewOrder } from '@/lib/commerce/audit'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'POST'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const db = supabaseAdmin()
  try {
    const access = await recordAccess(c.user)
    if (req.method === 'GET') {
      const pg = page(req, 25)
      const branch = q(req, 'branch') // <id> | none
      const visible = (cols: string, opts: { count: 'exact'; head?: boolean }) =>
        applyBranch(applyAccess(db.from('commerce_orders').select(cols, opts).eq('user_id', c.ownerId), access, 'order'), null, isUuid(branch) || branch === 'none' ? branch : null)
      let query = visible('*', { count: 'exact' })
      const status = q(req, 'status')
      if ((ORDER_STATUSES as readonly string[]).includes(status)) query = query.eq('status', status)
      if (status === 'open') query = query.in('status', ['new', 'confirmed', 'paid', 'shipped'])
      if (status === 'approval') query = query.eq('approval_status', 'pending')
      const payment = q(req, 'payment')
      if ((PAYMENT_STATUSES as readonly string[]).includes(payment)) query = query.eq('payment_status', payment)
      if (payment === 'pending') query = query.not('status', 'in', '(cancelled,returned)') // nobody waits for the money of a closed order
      const contact = q(req, 'contact_id')
      if (isUuid(contact)) query = query.eq('contact_id', contact)
      const phone = q(req, 'phone').replace(/\D/g, '')
      if (phone.length >= 7) query = query.eq('customer_phone', phone)
      const search = orderSearch(q(req, 'q'))
      if (search) query = query.or(search)
      const tz = q(req, 'from') || q(req, 'to') ? await accountTz(db, c.ownerId) : 'UTC'
      const [from, to] = ['from', 'to'].map(k => (q(req, k) === 'today' ? localDay(Date.now(), tz) : q(req, k)))
      if (isDay(from)) query = query.gte('created_at', startOfDayUtc(from, tz))
      if (isDay(to)) query = query.lt('created_at', startOfDayUtc(addDays(to, 1), tz))
      const { data, count, error } = await query.order('created_at', { ascending: false }).range(pg.from, pg.to)
      if (error) throw error
      // Counts for the tabs, whatever is searched or filtered in the list.
      const countOf = async (col: string, value: string) => {
        const { count: n, error: e } = await visible('id', { count: 'exact', head: true }).eq(col, value)
        if (e) throw e
        return n || 0
      }
      const [approval, ...perStatus] = await Promise.all([countOf('approval_status', 'pending'), ...ORDER_STATUSES.map(s => countOf('status', s))])
      const counts: Record<string, number> = { all: perStatus.reduce((a, n) => a + n, 0), approval, ...Object.fromEntries(ORDER_STATUSES.map((s, i) => [s, perStatus[i]])) }
      return res.status(200).json({ orders: data || [], total: count || 0, page: pg.page, limit: pg.limit, counts })
    }

    if (await orderLimitReached(c.ownerId, c.access)) return res.status(403).json(ORDER_LIMIT_ERROR(c.access.maxOrdersMonth))
    const b = body(req)
    if (isUuid(b.contact_id) && await hiddenLink(access, { contact: b.contact_id })) return res.status(400).json(CUSTOMER_NOT_OPEN)
    const result = await createOrder({
      userId: c.ownerId, actorId: c.actorId,
      contactId: isUuid(b.contact_id) ? b.contact_id : null,
      customerName: b.customer_name, customerPhone: String(b.customer_phone || ''),
      instanceId: isUuid(b.instance_id) ? b.instance_id : null,
      language: b.language, items: Array.isArray(b.items) ? b.items : [], currency: b.currency,
      discountPct: b.discount_pct, notes: b.notes, address: b.address && typeof b.address === 'object' ? b.address : null,
      deliveryFee: b.delivery_fee === '' || b.delivery_fee === undefined ? null : b.delivery_fee,
      source: b.source === 'chat' ? 'chat' : 'manual', priceListId: isUuid(b.price_list_id) ? b.price_list_id : null,
      priceListsAllowed: c.access.priceLists, canApprove: isManager(c.user), paymentMethod: null,
      expectedTotal: b.expected_total === undefined || b.expected_total === '' ? null : b.expected_total,
    })
    await auditNewOrder(req, c.user, result.order)
    return res.status(201).json(result)
  } catch (e) { return sendError(res, e, 'orders') }
}
