// Orders: creation (catalog prices, price lists, VAT, delivery zone, exchange
// rate at order time), status changes with WhatsApp notifications, payments,
// delivery address, and the lookups other modules use (receipt matching,
// store connectors). Server-side only.
import { supabaseAdmin } from '@/lib/supabase'
import { FULL_ACCESS, applyAccess } from '@/lib/governance/scope'
import { isCurrency, type OrderStatus, type CommerceLang } from './constants'
import { computeTotals, rateFor, roundMoney, toNumber, formatMoney, needsDiscountApproval, paymentStatusFor, listPrice } from './money'
import { matchZone, zoneFee, isLatLng, mapsUrl, type ZoneLike } from './geo'
import { canTransition, STATUS_TIMESTAMP, RESTOCK_STATUSES, statusText, statusNotifyEnabled, renderText, summaryLabel, messageText, normLang } from './status'
import { makePaymentReference, rankPaymentMatches, type MatchInput } from './reference'
import { adjustStock, type ProductRow } from './catalog'
import { sendText, notifyAccount } from './messaging'
import { getCommerceSettings, type CommerceSettings, type DB } from './settings'

export interface Address { text?: string | null; city?: string | null; lat?: number | null; lng?: number | null; name?: string | null }

export interface OrderRow {
  id: string; user_id: string; number: number; contact_id: string | null; instance_id: string | null
  customer_name: string | null; customer_phone: string | null; language: string
  status: OrderStatus; payment_status: string; payment_method: string | null; payment_reference: string | null
  currency: string; base_currency: string; exchange_rate: number
  subtotal: number; discount_pct: number; discount_total: number; vat_rate: number; prices_include_vat: boolean
  vat_total: number; delivery_fee: number; total: number; amount_paid: number
  address: Address | null; delivery_zone_id: string | null; awaiting: string | null; notes: string | null
  source: string; external_source: string | null; external_id: string | null; price_list_id: string | null
  approval_status: string; subscription_id: string | null; created_at: string; updated_at: string
  [k: string]: unknown
}

export interface OrderItemRow {
  id: string; order_id: string; product_id: string | null; name: string; sku: string | null; image_url: string | null
  unit_price: number; quantity: number; line_total: number; vat_rate: number | null
}

export class CommerceError extends Error {
  constructor(public code: string, message: string, public status = 400, public extra: Record<string, unknown> = {}) { super(message) }
}

const num = (v: unknown) => toNumber(v)

export interface ItemInput { product_id?: string | null; name?: string; sku?: string | null; unit_price?: number | string; quantity?: number | string; image_url?: string | null; vat_rate?: number | null }

export interface CreateOrderInput {
  userId: string
  actorId?: string | null
  contactId?: string | null
  customerName?: string | null
  customerPhone: string
  instanceId?: string | null
  language?: string | null
  items: ItemInput[]
  currency?: string | null
  discountPct?: number | null
  notes?: string | null
  address?: Address | null
  /** Manual delivery fee; null/undefined = from the matching zone. */
  deliveryFee?: number | null
  deliveryZoneId?: string | null
  source: string
  externalSource?: string | null
  externalId?: string | null
  priceListId?: string | null
  subscriptionId?: string | null
  paymentMethod?: string | null
  status?: OrderStatus
  /** Price lists / approvals are on the plan (Business). */
  priceListsAllowed?: boolean
  /** The caller may approve large discounts (owner / team admin). */
  canApprove?: boolean
  /** Reserve stock for products that track inventory (default true) and refuse when short. */
  reserveStock?: boolean
  /** Ask the customer for their location when there is no address (chat orders). */
  awaitAddress?: boolean
}

/** Price list the customer buys with: explicit, else the one assigned to the contact. */
async function resolvePriceList(db: DB, userId: string, contactId: string | null | undefined, explicitId: string | null | undefined) {
  let listId = explicitId || null
  if (!listId && contactId) {
    const { data } = await db.from('commerce_customer_price_lists').select('price_list_id').eq('user_id', userId).eq('contact_id', contactId).maybeSingle()
    listId = (data?.price_list_id as string) || null
  }
  if (!listId) return null
  const { data: list } = await db.from('commerce_price_lists').select('*').eq('id', listId).eq('user_id', userId).eq('is_active', true).maybeSingle()
  if (!list) return null
  const { data: fixed } = await db.from('commerce_price_list_items').select('product_id, price').eq('price_list_id', listId)
  return { list, fixed: new Map((fixed || []).map(r => [String(r.product_id), num(r.price)])) }
}

/** Converts `amount` from one currency to another through the base currency. null when a rate is unknown. */
export function convert(amount: number, from: string, to: string, s: Pick<CommerceSettings, 'base_currency' | 'fx_rates'>): number | null {
  if (from === to) return amount
  const rf = rateFor(from, s.base_currency, s.fx_rates)
  const rt = rateFor(to, s.base_currency, s.fx_rates)
  if (!rf || !rt) return null
  return (amount / rf) * rt
}

async function nextNumber(db: DB, userId: string): Promise<number> {
  const { data } = await db.from('commerce_orders').select('number').eq('user_id', userId).order('number', { ascending: false }).limit(1)
  return (Number(data?.[0]?.number) || 1000) + 1
}

export async function logEvent(db: DB, order: Pick<OrderRow, 'id' | 'user_id'>, type: string, e: { from?: string | null; to?: string | null; actorId?: string | null; details?: Record<string, unknown> } = {}) {
  try {
    await db.from('commerce_order_events').insert({
      order_id: order.id, user_id: order.user_id, type, from_value: e.from ?? null, to_value: e.to ?? null,
      actor_id: e.actorId || null, details: e.details || {},
    })
  } catch { /* the timeline is best-effort */ }
}

/** Delivery zone + fee for an address (null zone = outside every zone). */
export async function quoteDelivery(db: DB, userId: string, address: Address, subtotal: number, currency: string, s: CommerceSettings) {
  const { data: zones } = await db.from('commerce_delivery_zones').select('*').eq('user_id', userId).eq('is_active', true).order('sort_order')
  const zone = matchZone((zones || []) as (ZoneLike & { currency: string })[], address, { lat: s.store_lat ?? undefined, lng: s.store_lng ?? undefined })
  if (!zone) return { zone: null, fee: 0, belowMinimum: false, freeDelivery: false, hasZones: (zones || []).length > 0 }
  const zoneCurrency = String(zone.currency || currency)
  const sub = convert(subtotal, currency, zoneCurrency, s) ?? subtotal
  const f = zoneFee(zone, sub)
  const fee = convert(f.fee, zoneCurrency, currency, s) ?? f.fee
  return { zone, fee: roundMoney(fee, currency), belowMinimum: f.belowMinimum, freeDelivery: f.freeDelivery, hasZones: true }
}

export async function createOrder(orderInput: CreateOrderInput): Promise<{ order: OrderRow; items: OrderItemRow[]; warnings: string[] }> {
  let input = orderInput
  const db = supabaseAdmin()
  const s = await getCommerceSettings(input.userId, db)
  const warnings: string[] = []
  if (!input.items?.length) throw new CommerceError('no_items', 'Add at least one item')
  if (input.items.length > 100) throw new CommerceError('too_many_items', 'At most 100 items per order')
  const phone = String(input.customerPhone || '').replace(/[^0-9]/g, '')
  if (phone.length < 7 || phone.length > 15) throw new CommerceError('invalid_phone', 'Enter the customer phone number with the country code')

  // Only the account's own number / contact may be linked to the order.
  if (input.instanceId) {
    const { data } = await db.from('whatsapp_instances').select('id').eq('id', input.instanceId).eq('user_id', input.userId).maybeSingle()
    if (!data) input = { ...input, instanceId: null }
  }
  if (input.contactId) {
    const { data } = await db.from('contacts').select('id').eq('id', input.contactId).eq('user_id', input.userId).maybeSingle()
    if (!data) input = { ...input, contactId: null }
  }
  if (!input.contactId) {
    const { data } = await db.from('contacts').select('id').eq('user_id', input.userId).in('phone', [phone, `+${phone}`]).limit(1)
    if (data?.[0]?.id) input = { ...input, contactId: String(data[0].id) }
  }

  const productIds = [...new Set(input.items.map(i => i.product_id).filter((x): x is string => !!x))]
  const products = new Map<string, ProductRow>()
  if (productIds.length) {
    const { data, error } = await db.from('commerce_products').select('*').eq('user_id', input.userId).in('id', productIds)
    if (error) throw error
    for (const p of data || []) products.set(String(p.id), p as ProductRow)
  }
  const firstProduct = productIds.length ? products.get(productIds[0]) : undefined
  const currency = String(input.currency || firstProduct?.currency || s.base_currency).toUpperCase()
  if (!isCurrency(currency)) throw new CommerceError('invalid_currency', 'Unsupported currency')

  const pl = input.priceListsAllowed ? await resolvePriceList(db, input.userId, input.contactId, input.priceListId) : null

  const lines: (Omit<OrderItemRow, 'id' | 'order_id' | 'line_total'> & { line_total?: number })[] = []
  const stockMoves: { productId: string; delta: number }[] = []
  for (const it of input.items) {
    const qty = Math.floor(num(it.quantity) || 1)
    if (qty < 1 || qty > 100000) throw new CommerceError('invalid_quantity', 'Quantities must be whole numbers from 1')
    if (it.product_id) {
      const p = products.get(it.product_id)
      if (!p) throw new CommerceError('product_not_found', 'A product in this order no longer exists', 404, { product_id: it.product_id })
      if (!p.is_active && input.reserveStock !== false) throw new CommerceError('product_inactive', `${p.name} is not available`, 409, { product_id: p.id })
      if (p.track_inventory && input.reserveStock !== false && p.stock_qty < qty) {
        throw new CommerceError('out_of_stock', `Only ${Math.max(0, p.stock_qty)} of ${p.name} in stock`, 409, { product_id: p.id, available: Math.max(0, p.stock_qty) })
      }
      let unit = it.unit_price !== undefined && it.unit_price !== '' && input.source !== 'chat' ? num(it.unit_price) : num(p.price)
      if (it.unit_price === undefined || it.unit_price === '' || input.source === 'chat') {
        if (pl) unit = listPrice(unit, { fixed: pl.fixed.get(p.id) ?? null, discountPct: qty >= (pl.list.min_quantity || 1) ? pl.list.discount_pct : 0, currency: p.currency })
        const converted = convert(unit, p.currency, currency, s)
        if (converted === null) throw new CommerceError('fx_rate_missing', `Add an exchange rate for ${p.currency} → ${currency} in Commerce settings`, 400, { from: p.currency, to: currency })
        unit = converted
      }
      lines.push({ product_id: p.id, name: p.name, sku: p.sku, image_url: p.image_url, unit_price: roundMoney(unit, currency), quantity: qty, vat_rate: p.vat_rate === null ? null : num(p.vat_rate) })
      if (p.track_inventory && input.reserveStock !== false) stockMoves.push({ productId: p.id, delta: -qty })
    } else {
      const name = String(it.name || '').trim().slice(0, 300)
      const unit = num(it.unit_price)
      if (!name) throw new CommerceError('item_name_required', 'Each custom item needs a name')
      if (!(unit >= 0)) throw new CommerceError('invalid_price', 'Invalid item price')
      lines.push({ product_id: null, name, sku: it.sku ? String(it.sku).slice(0, 100) : null, image_url: null, unit_price: roundMoney(unit, currency), quantity: qty, vat_rate: it.vat_rate ?? null })
    }
  }

  const discountPct = Math.min(100, Math.max(0, num(input.discountPct)))
  const prelim = computeTotals({ lines: lines.map(l => ({ unitPrice: l.unit_price, quantity: l.quantity, vatRate: l.vat_rate })), currency, vatRate: s.vat_rate, pricesIncludeVat: s.prices_include_vat, discountPct })

  // Delivery fee: manual value, else the zone of the address.
  let address: Address | null = input.address ? cleanAddress(input.address) : null
  let zoneId: string | null = input.deliveryZoneId || null
  let deliveryFee = input.deliveryFee === null || input.deliveryFee === undefined ? 0 : Math.max(0, num(input.deliveryFee))
  if (address && (input.deliveryFee === null || input.deliveryFee === undefined)) {
    const q = await quoteDelivery(db, input.userId, address, prelim.subtotal - prelim.discountTotal, currency, s)
    if (q.zone) { zoneId = q.zone.id; deliveryFee = q.fee; if (q.belowMinimum) warnings.push('below_minimum_order') }
    else if (q.hasZones) warnings.push('outside_delivery_zones')
  }
  const totals = computeTotals({ lines: lines.map(l => ({ unitPrice: l.unit_price, quantity: l.quantity, vatRate: l.vat_rate })), currency, vatRate: s.vat_rate, pricesIncludeVat: s.prices_include_vat, discountPct, deliveryFee })

  const rate = rateFor(currency, s.base_currency, s.fx_rates)
  if (!rate) warnings.push('fx_rate_missing')

  const approvalNeeded = !!input.priceListsAllowed && needsDiscountApproval(discountPct, s.discount_approval_pct) && !input.canApprove
  const lang: CommerceLang = normLang(input.language || s.default_language)

  const base = {
    user_id: input.userId, contact_id: input.contactId || null, instance_id: input.instanceId || null,
    customer_name: input.customerName ? String(input.customerName).slice(0, 200) : null, customer_phone: phone, language: lang,
    status: input.status || 'new', payment_status: 'unpaid', payment_method: input.paymentMethod || null,
    currency, base_currency: s.base_currency, exchange_rate: rate || 0,
    subtotal: totals.subtotal, discount_pct: discountPct, discount_total: totals.discountTotal, vat_rate: s.vat_rate,
    prices_include_vat: s.prices_include_vat, vat_total: totals.vatTotal, delivery_fee: totals.deliveryFee, total: totals.total,
    address, delivery_zone_id: zoneId, awaiting: !address && input.awaitAddress ? 'address' : null,
    notes: input.notes ? String(input.notes).slice(0, 2000) : null, source: input.source,
    external_source: input.externalSource || null, external_id: input.externalId || null,
    price_list_id: pl?.list?.id || null, subscription_id: input.subscriptionId || null,
    approval_status: approvalNeeded ? 'pending' : 'not_required', created_by: input.actorId || null,
  }

  let order: OrderRow | null = null
  for (let attempt = 0; attempt < 6 && !order; attempt++) {
    const number = await nextNumber(db, input.userId) + attempt
    const { data, error } = await db.from('commerce_orders').insert({ ...base, number, payment_reference: makePaymentReference(number) }).select('*').maybeSingle()
    if (!error && data) { order = data as OrderRow; break }
    if (error && error.code !== '23505') throw error
  }
  if (!order) throw new CommerceError('number_conflict', 'Could not number the order, please retry', 409)

  const { data: itemRows, error: itemErr } = await db.from('commerce_order_items').insert(lines.map((l, i) => ({
    ...l, order_id: order!.id, user_id: input.userId, line_total: totals.lines[i].lineTotal,
  }))).select('*')
  if (itemErr) {
    await db.from('commerce_orders').delete().eq('id', order.id)
    throw itemErr
  }
  if (stockMoves.length) await adjustStock(db, input.userId, stockMoves)
  await logEvent(db, order, 'created', { to: order.status, actorId: input.actorId, details: { source: input.source, warnings } })

  if (approvalNeeded) {
    await notifyAccount(input.userId, {
      code: 'commerce_discount_approval', type: 'warning', managersOnly: true,
      title: 'Discount needs approval', body: `Order #${order.number}: ${discountPct}% discount`,
      link: `/dashboard/commerce/orders/${order.id}`, params: { number: order.number, pct: discountPct, by: input.customerName || '' },
    })
  }
  if (['chat', 'api', 'subscription'].includes(input.source)) {
    await notifyAccount(input.userId, {
      code: 'commerce_order_new', type: 'info', title: `New order #${order.number}`, body: `${order.customer_name || phone}: ${formatMoney(order.total, currency, 'en')}`,
      orderId: order.id, link: `/dashboard/commerce/orders/${order.id}`, params: { number: order.number, customer: order.customer_name || phone, total: formatMoney(order.total, currency, 'en') },
    })
  }
  return { order, items: (itemRows || []) as OrderItemRow[], warnings }
}

export function cleanAddress(a: Address): Address | null {
  const out: Address = {}
  if (a.text) out.text = String(a.text).trim().slice(0, 500)
  if (a.city) out.city = String(a.city).trim().slice(0, 120)
  if (a.name) out.name = String(a.name).trim().slice(0, 200)
  const lat = a.lat === null || a.lat === undefined ? NaN : Number(a.lat)
  const lng = a.lng === null || a.lng === undefined ? NaN : Number(a.lng)
  if (isLatLng(lat, lng)) { out.lat = lat; out.lng = lng }
  return Object.keys(out).length ? out : null
}

export async function getOrder(db: DB, userId: string, orderId: string): Promise<{ order: OrderRow; items: OrderItemRow[] } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return null
  const { data: order, error } = await db.from('commerce_orders').select('*').eq('id', orderId).eq('user_id', userId).maybeSingle()
  if (error) throw error
  if (!order) return null
  const { data: items } = await db.from('commerce_order_items').select('*').eq('order_id', orderId).order('created_at')
  return { order: order as OrderRow, items: (items || []) as OrderItemRow[] }
}

/** Recalculates totals after an address / fee / discount change. */
async function recompute(db: DB, order: OrderRow, items: OrderItemRow[], patch: Partial<OrderRow>): Promise<OrderRow> {
  const merged = { ...order, ...patch }
  const totals = computeTotals({
    lines: items.map(i => ({ unitPrice: num(i.unit_price), quantity: i.quantity, vatRate: i.vat_rate === null ? null : num(i.vat_rate) })),
    currency: merged.currency, vatRate: num(merged.vat_rate), pricesIncludeVat: merged.prices_include_vat, discountPct: num(merged.discount_pct), deliveryFee: num(merged.delivery_fee),
  })
  const ps = paymentStatusFor(num(order.amount_paid), totals.total, order.currency)
  const update = {
    ...patch, subtotal: totals.subtotal, discount_total: totals.discountTotal, vat_total: totals.vatTotal, delivery_fee: totals.deliveryFee, total: totals.total,
    payment_status: order.payment_status === 'refunded' ? 'refunded' : ps === 'unpaid' && order.payment_status === 'pending' ? 'pending' : ps,
    updated_at: new Date().toISOString(),
  }
  const { data, error } = await db.from('commerce_orders').update(update).eq('id', order.id).eq('user_id', order.user_id).select('*').maybeSingle()
  if (error) throw error
  return data as OrderRow
}

/** Sets the delivery address (dashboard, or a location shared in the chat) and the zone's fee. */
export async function setOrderAddress(userId: string, orderId: string, address: Address, opts: { actorId?: string | null; manualFee?: number | null } = {}) {
  const db = supabaseAdmin()
  const found = await getOrder(db, userId, orderId)
  if (!found) throw new CommerceError('not_found', 'Order not found', 404)
  const s = await getCommerceSettings(userId, db)
  const clean = cleanAddress(address)
  if (!clean) throw new CommerceError('invalid_address', 'Enter an address or a location')
  let zoneId: string | null = null
  let fee = num(found.order.delivery_fee)
  let outside = false
  if (opts.manualFee !== null && opts.manualFee !== undefined) fee = Math.max(0, num(opts.manualFee))
  else {
    const q = await quoteDelivery(db, userId, clean, num(found.order.subtotal) - num(found.order.discount_total), found.order.currency, s)
    if (q.zone) { zoneId = q.zone.id; fee = q.fee } else if (q.hasZones) outside = true
  }
  const order = await recompute(db, found.order, found.items, { address: clean, delivery_zone_id: zoneId, delivery_fee: fee, awaiting: null })
  await logEvent(db, order, 'address', { actorId: opts.actorId, details: { address: clean, zone_id: zoneId, fee, outside } })
  return { order, items: found.items, zoneId, outside, zoneName: zoneId ? await zoneName(db, zoneId) : null }
}

async function zoneName(db: DB, id: string): Promise<string | null> {
  const { data } = await db.from('commerce_delivery_zones').select('name').eq('id', id).maybeSingle()
  return (data?.name as string) || null
}

/** WhatsApp text: items + totals in the customer's language. */
export function orderSummaryText(order: OrderRow, items: OrderItemRow[], lang?: CommerceLang): string {
  const L = lang || normLang(order.language)
  const m = (v: number) => formatMoney(num(v), order.currency, L)
  const lines = items.map(i => `• ${i.quantity} × ${i.name} — ${m(num(i.line_total))}`)
  const totals: string[] = [`${summaryLabel('subtotal', L)}: ${m(order.subtotal)}`]
  if (num(order.discount_total) > 0) totals.push(`${summaryLabel('discount', L)}: −${m(order.discount_total)}`)
  if (num(order.delivery_fee) > 0) totals.push(`${summaryLabel('delivery', L)}: ${m(order.delivery_fee)}`)
  if (num(order.vat_total) > 0) totals.push(order.prices_include_vat ? `${summaryLabel('vat', L)} (${summaryLabel('vat_included', L)}): ${m(order.vat_total)}` : `${summaryLabel('vat', L)}: ${m(order.vat_total)}`)
  totals.push(`*${summaryLabel('total', L)}: ${m(order.total)}*`)
  if (order.address?.lat !== undefined && order.address?.lat !== null && order.address?.lng !== undefined && order.address?.lng !== null) totals.push(mapsUrl(Number(order.address.lat), Number(order.address.lng)))
  else if (order.address?.text) totals.push(order.address.text)
  return renderText(messageText('order_summary', L), { number: order.number, items: lines.join('\n'), totals: totals.join('\n') })
}

/** Sends the order summary to the customer. */
export async function sendOrderSummary(userId: string, orderId: string, actorId?: string | null) {
  const db = supabaseAdmin()
  const found = await getOrder(db, userId, orderId)
  if (!found) throw new CommerceError('not_found', 'Order not found', 404)
  const { order, items } = found
  const r = await sendText({ userId, phone: String(order.customer_phone || ''), text: orderSummaryText(order, items), instanceId: order.instance_id, contactId: order.contact_id, sentBy: actorId || undefined })
  await logEvent(db, order, 'notification', { to: 'summary', actorId, details: { ok: r.ok, error: r.error || null } })
  return r
}

export interface StatusChange { to: OrderStatus; actorId?: string | null; notify?: boolean; tracking?: string | null; note?: string | null; force?: boolean }

/** Moves an order to a new status: timestamps, stock, timeline, and the customer's WhatsApp message. */
export async function updateOrderStatus(userId: string, orderId: string, change: StatusChange) {
  const db = supabaseAdmin()
  const found = await getOrder(db, userId, orderId)
  if (!found) throw new CommerceError('not_found', 'Order not found', 404)
  const { order, items } = found
  if (!change.force && !canTransition(order.status, change.to)) {
    throw new CommerceError('invalid_transition', `An order that is ${order.status} cannot become ${change.to}`, 409, { from: order.status, to: change.to })
  }
  if (order.approval_status === 'pending' && ['confirmed', 'paid', 'shipped', 'delivered'].includes(change.to)) {
    throw new CommerceError('approval_pending', 'This order’s discount is waiting for a manager’s approval', 409)
  }
  const now = new Date().toISOString()
  const patch: Record<string, unknown> = { status: change.to, updated_at: now }
  const tsCol = STATUS_TIMESTAMP[change.to]
  if (tsCol) patch[tsCol] = now
  if (change.to === 'paid' && order.payment_status !== 'paid') { patch.payment_status = 'paid'; patch.amount_paid = order.total }
  if (change.to === 'returned' && order.payment_status === 'paid') patch.payment_status = 'refunded'
  // Compare-and-set on the status: two clicks / a webhook race change it once.
  const { data: updated, error } = await db.from('commerce_orders').update(patch).eq('id', order.id).eq('user_id', userId).eq('status', order.status).select('*').maybeSingle()
  if (error) throw error
  if (!updated) throw new CommerceError('conflict', 'The order changed meanwhile, reload it', 409)

  if (RESTOCK_STATUSES.includes(change.to) && order.source !== 'external' && !order.external_source) {
    await adjustStock(db, userId, items.filter(i => i.product_id).map(i => ({ productId: i.product_id!, delta: i.quantity })))
  }
  await logEvent(db, updated as OrderRow, 'status', { from: order.status, to: change.to, actorId: change.actorId, details: change.note ? { note: String(change.note).slice(0, 500) } : {} })
  if (change.to !== 'new' && change.notify !== false) await notifyStatus(updated as OrderRow, change.tracking, change.actorId)
  // CRM growth: points, coupons, referrals, review request, cart recovery (lib/growth/purchase.ts).
  if (change.to === 'paid') try { const u = updated as OrderRow; await (await import('@/lib/growth/purchase')).recordPurchase({ userId, phone: u.customer_phone || '', name: u.customer_name, amount: num(u.total), currency: u.currency, orderRef: u.external_source && u.external_id ? `${u.external_source}:${u.external_id}` : `commerce:${u.id}`, source: 'commerce' }) } catch (e) { console.error('[commerce] growth purchase hook:', (e as Error)?.message) }
  return updated as OrderRow
}

/** The customer's WhatsApp message for the order's current status (if that message is on). */
export async function notifyStatus(order: OrderRow, tracking?: string | null, actorId?: string | null) {
  if (order.status === 'new' || !order.customer_phone) return
  const db = supabaseAdmin()
  const s = await getCommerceSettings(order.user_id, db)
  const setting = s.status_notifications[order.status]
  if (!statusNotifyEnabled(setting)) return
  const lang = normLang(order.language)
  const total = formatMoney(num(order.total), order.currency, lang)
  const text = renderText(statusText(order.status as Exclude<OrderStatus, 'new'>, lang, setting), {
    name: order.customer_name || '', number: order.number, total, store: s.store_name || '',
    tracking: tracking ? renderText(summaryLabel('tracking', lang), { value: tracking }) : '',
    link: '',
  })
  const tpl = setting?.meta_template ? { name: String(setting.meta_template), language: lang, params: [order.customer_name || '-', String(order.number), total] } : null
  const r = await sendText({ userId: order.user_id, phone: order.customer_phone, text, instanceId: order.instance_id, contactId: order.contact_id, template: tpl, sentBy: actorId || undefined })
  await logEvent(db, order, 'notification', { to: order.status, actorId, details: { ok: r.ok, error: r.error || null, method: r.method || null } })
}

export interface PaymentRecord {
  orderId: string
  amount: number
  provider: string
  method?: string | null
  providerRef?: string | null
  paymentId?: string | null
  installmentId?: string | null
  actorId?: string | null
  raw?: Record<string, unknown>
}

/**
 * Records money received for an order (webhook, manual entry, matched receipt).
 * Idempotent per payment row: a payment already marked paid is not counted
 * twice. A fully paid order in new / confirmed moves to `paid` (customer notified).
 */
export async function recordPayment(userId: string, p: PaymentRecord): Promise<{ order: OrderRow; counted: boolean }> {
  const db = supabaseAdmin()
  const found = await getOrder(db, userId, p.orderId)
  if (!found) throw new CommerceError('not_found', 'Order not found', 404)
  const amount = roundMoney(num(p.amount), found.order.currency)
  if (!(amount > 0)) throw new CommerceError('invalid_amount', 'Amount must be more than 0')
  const now = new Date().toISOString()

  let paymentId = p.paymentId || null
  if (paymentId) {
    const { data: flipped } = await db.from('commerce_payments').update({ status: 'paid', paid_at: now, updated_at: now, ...(p.raw ? { raw: p.raw } : {}) })
      .eq('id', paymentId).eq('user_id', userId).neq('status', 'paid').select('id').maybeSingle()
    if (!flipped) return { order: found.order, counted: false }
  } else {
    const { data: inserted, error } = await db.from('commerce_payments').insert({
      user_id: userId, order_id: p.orderId, installment_id: p.installmentId || null, provider: p.provider, method: p.method || null,
      amount, currency: found.order.currency, status: 'paid', provider_ref: p.providerRef || null, paid_at: now,
      raw: p.raw || {}, created_by: p.actorId || null,
    }).select('id').maybeSingle()
    if (error) {
      if (error.code === '23505') return { order: found.order, counted: false } // same provider ref already recorded
      throw error
    }
    paymentId = (inserted?.id as string) || null
  }

  if (p.installmentId) {
    await db.from('commerce_installments').update({ status: 'paid', paid_at: now, payment_id: paymentId, updated_at: now }).eq('id', p.installmentId).eq('user_id', userId)
  }

  // Re-read before adding: concurrent payments each add their own amount.
  const { data: fresh } = await db.from('commerce_orders').select('*').eq('id', p.orderId).maybeSingle()
  const cur = (fresh || found.order) as OrderRow
  const paid = roundMoney(num(cur.amount_paid) + amount, cur.currency)
  const ps = paymentStatusFor(paid, num(cur.total), cur.currency)
  const patch: Record<string, unknown> = { amount_paid: paid, payment_status: ps, payment_method: p.method || cur.payment_method, updated_at: now }
  const { data: updated } = await db.from('commerce_orders').update(patch).eq('id', cur.id).select('*').maybeSingle()
  let order = (updated || cur) as OrderRow
  await logEvent(db, order, 'payment', { to: ps, actorId: p.actorId, details: { amount, provider: p.provider, method: p.method || null, payment_id: paymentId } })

  if (ps === 'paid') {
    await notifyAccount(userId, {
      code: 'commerce_order_paid', type: 'success', title: `Order #${order.number} paid`, body: formatMoney(paid, order.currency, 'en'),
      orderId: order.id, link: `/dashboard/commerce/orders/${order.id}`, params: { number: order.number, total: formatMoney(paid, order.currency, 'en'), method: p.method || p.provider },
    })
    if (order.status === 'new' || order.status === 'confirmed') {
      try { order = await updateOrderStatus(userId, order.id, { to: 'paid', actorId: p.actorId }) } catch { /* e.g. approval pending: the payment is recorded, the status stays */ }
    }
    await import('@/lib/automation-hooks/emit').then(m => m.emitOrderPaid(userId, order)).catch(() => {}) // Zapier / Make: order.paid
  }
  return { order, counted: true }
}

/** Approve / reject a pending large discount (owner or team admin). */
export async function decideApproval(userId: string, orderId: string, approve: boolean, actorId: string) {
  const db = supabaseAdmin()
  const now = new Date().toISOString()
  const { data, error } = await db.from('commerce_orders')
    .update({ approval_status: approve ? 'approved' : 'rejected', approved_by: actorId, approved_at: now, updated_at: now })
    .eq('id', orderId).eq('user_id', userId).eq('approval_status', 'pending').select('*').maybeSingle()
  if (error) throw error
  if (!data) throw new CommerceError('not_pending', 'This order is not waiting for approval', 409)
  await logEvent(db, data as OrderRow, 'approval', { to: approve ? 'approved' : 'rejected', actorId })
  return data as OrderRow
}

// ── For other modules ────────────────────────────────────────────────────────

/**
 * Orders a manual transfer (InstaPay / Vodafone Cash / bank receipt) may pay:
 * unpaid or partly paid orders of the last 60 days, ranked by reference,
 * amount still due, customer phone and currency. Used by receipt reading.
 */
export async function findOrdersForPaymentMatch(userId: string, input: MatchInput & { limit?: number }, access = FULL_ACCESS) {
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 60 * 86400000).toISOString()
  const { data, error } = await applyAccess(db.from('commerce_orders')
    .select('id, number, total, amount_paid, currency, payment_reference, customer_phone, customer_name, status, payment_status, created_at')
    .eq('user_id', userId).in('payment_status', ['unpaid', 'pending', 'partially_paid']).not('status', 'in', '(cancelled,returned)')
    .gte('created_at', since), access, 'order').order('created_at', { ascending: false }).limit(500)
  if (error) throw error
  const rows = (data || []).map(o => ({ ...(o as Record<string, unknown>), id: String(o.id), number: Number(o.number), total: num(o.total), amount_paid: num(o.amount_paid), currency: String(o.currency), payment_reference: (o.payment_reference as string) || null, customer_phone: (o.customer_phone as string) || null, created_at: String(o.created_at) }))
  return rankPaymentMatches(rows, input).slice(0, Math.min(20, input.limit || 5))
}

export interface ExternalOrderInput {
  external_id: string
  customer_phone: string
  customer_name?: string | null
  currency?: string
  status?: OrderStatus
  payment_status?: 'unpaid' | 'paid' | 'refunded'
  items: { external_product_id?: string; name: string; sku?: string | null; unit_price: number; quantity: number }[]
  delivery_fee?: number
  discount_total?: number
  address?: Address | null
  notes?: string | null
  created_at?: string
}

/**
 * Store connectors: creates the order once (keyed on source + external_id),
 * later calls only move its status / payment. No stock is reserved (the store
 * owns the stock) and no WhatsApp message is sent on creation; status changes
 * after that notify the customer like any order.
 */
export async function upsertExternalOrder(userId: string, source: string, o: ExternalOrderInput, actorId?: string | null): Promise<{ order: OrderRow; created: boolean }> {
  const db = supabaseAdmin()
  const extId = String(o.external_id || '').slice(0, 200)
  if (!extId) throw new CommerceError('external_id_required', 'external_id required')
  const { data: existing } = await db.from('commerce_orders').select('*').eq('user_id', userId).eq('external_source', source).eq('external_id', extId).maybeSingle()
  if (existing) {
    let order = existing as OrderRow
    if (o.status && o.status !== order.status && canTransition(order.status, o.status)) {
      order = await updateOrderStatus(userId, order.id, { to: o.status })
    }
    if (o.payment_status === 'paid' && order.payment_status !== 'paid') {
      order = (await recordPayment(userId, { orderId: order.id, amount: num(order.total) - num(order.amount_paid), provider: source, providerRef: `${source}:${extId}` })).order
    }
    return { order, created: false }
  }
  // Map external product ids to catalog rows of the same source (for reports / stock alerts).
  const extProductIds = o.items.map(i => i.external_product_id).filter((x): x is string => !!x)
  const map = new Map<string, string>()
  if (extProductIds.length) {
    const { data } = await db.from('commerce_products').select('id, external_id').eq('user_id', userId).eq('external_source', source).in('external_id', extProductIds)
    for (const r of data || []) map.set(String(r.external_id), String(r.id))
  }
  const sub = o.items.reduce((s, i) => s + num(i.unit_price) * Math.max(1, Math.floor(num(i.quantity))), 0)
  const discountPct = sub > 0 && o.discount_total ? Math.min(100, (num(o.discount_total) / sub) * 100) : 0
  const { order } = await createOrder({
    userId, actorId, customerPhone: o.customer_phone, customerName: o.customer_name, currency: o.currency, source: 'external',
    externalSource: source, externalId: extId, address: o.address || null, deliveryFee: o.delivery_fee ?? 0, discountPct,
    notes: o.notes, reserveStock: false,
    items: o.items.map(i => ({ product_id: i.external_product_id && map.get(i.external_product_id) ? map.get(i.external_product_id)! : null, name: i.name, sku: i.sku, unit_price: i.unit_price, quantity: i.quantity })),
  })
  let out = order
  if (o.payment_status === 'paid') out = (await recordPayment(userId, { orderId: order.id, amount: num(order.total), provider: source, providerRef: `${source}:${extId}` })).order
  if (o.status && o.status !== 'new' && o.status !== out.status && canTransition(out.status, o.status)) out = await updateOrderStatus(userId, out.id, { to: o.status, notify: false })
  return { order: out, created: true }
}
