// Orders: creation (catalog prices, price lists, VAT, delivery zone, exchange
// rate at order time), status changes with WhatsApp notifications, payments,
// delivery address, and the lookups other modules use (receipt matching,
// store connectors). Server-side only.
import { supabaseAdmin } from '@/lib/supabase'
import { isCurrency, ORDER_STATUSES, type OrderStatus, type CommerceLang } from './constants'
import { computeTotals, rateFor, roundMoney, toNumber, formatMoney, needsDiscountApproval, openInstallments, paymentStatusFor, listPrice, wholeLine } from './money'
import { FULL_ACCESS, applyAccess } from '@/lib/governance/scope'
import { matchZone, zoneFee, isLatLng, mapsUrl, type ZoneLike } from './geo'
import { approvalHold, AWAITS_NOTHING, canStoreMove, canTransition, STATUS_TIMESTAMP, RESTOCK_STATUSES, statusText, statusNotifyEnabled, renderText, summaryLabel, messageText, normLang } from './status'
import { makePaymentReference, rankPaymentMatches, type MatchInput } from './reference'
import { adjustStock, type ProductRow } from './catalog'
import { sendText, notifyAccount } from './messaging'
import { getCommerceSettings, type CommerceSettings, type DB } from './settings'
import { orderChanged, type OrderChange } from './order-hooks'
import { isMissingDbObjectNamed } from '@/lib/db-compat'
import type { FollowUps } from '@/lib/growth/purchase'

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
  /** The discount as an amount (accepted quote, store order). Wins over the percentage. */
  discountTotal?: number | null
  /** How the given prices count VAT; default = the store's setting. */
  pricesIncludeVat?: boolean
  /** VAT the customer already agreed to (accepted quote). */
  vatTotal?: number | null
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
  /** The total the user saw: the order is refused when it would come out differently. */
  expectedTotal?: number | null
  /** Sent by a store without asking for messages: automations must not write to the customer about it. */
  quiet?: boolean
}

/** Price list the customer buys with: explicit, else the one assigned to the contact. */
async function resolvePriceList(db: DB, userId: string, contactId: string | null | undefined, explicitId: string | null | undefined, productIds: string[]) {
  let listId = explicitId || null
  if (!listId && contactId) {
    const { data } = await db.from('commerce_customer_price_lists').select('price_list_id').eq('user_id', userId).eq('contact_id', contactId).maybeSingle()
    listId = (data?.price_list_id as string) || null
  }
  if (!listId) return null
  const { data: list } = await db.from('commerce_price_lists').select('*').eq('id', listId).eq('user_id', userId).eq('is_active', true).maybeSingle()
  if (!list) return null
  const { data: fixed, error } = await db.from('commerce_price_list_items').select('product_id, price').eq('price_list_id', listId).in('product_id', productIds)
  if (error) throw error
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

/**
 * Delivery zone + fee for an address (null zone = outside every zone).
 * `rateMissing`: the zone's fee is in a currency without an exchange rate, so
 * its amount in the order's currency is not known and somebody has to enter it.
 */
export async function quoteDelivery(db: DB, userId: string, address: Address, subtotal: number, currency: string, s: CommerceSettings) {
  const { data: zones } = await db.from('commerce_delivery_zones').select('*').eq('user_id', userId).eq('is_active', true).order('sort_order')
  const zone = matchZone((zones || []) as (ZoneLike & { currency: string })[], address, { lat: s.store_lat ?? undefined, lng: s.store_lng ?? undefined })
  if (!zone) return { zone: null, fee: 0, belowMinimum: false, freeDelivery: false, hasZones: (zones || []).length > 0, rateMissing: false }
  const zoneCurrency = String(zone.currency || currency)
  const sub = convert(subtotal, currency, zoneCurrency, s)
  if (sub === null) return { zone, fee: 0, belowMinimum: false, freeDelivery: false, hasZones: true, rateMissing: true }
  const f = zoneFee(zone, sub)
  return { zone, fee: roundMoney(convert(f.fee, zoneCurrency, currency, s) ?? 0, currency), belowMinimum: f.belowMinimum, freeDelivery: f.freeDelivery, hasZones: true, rateMissing: false }
}

/** The account's own contact: the given one, else the one with this phone number. */
async function resolveContact(db: DB, userId: string, contactId: string | null | undefined, phone: string): Promise<string | null> {
  if (contactId) {
    const { data } = await db.from('contacts').select('id').eq('id', contactId).eq('user_id', userId).maybeSingle()
    if (data) return String(data.id)
  }
  if (phone.length < 7) return null
  const { data } = await db.from('contacts').select('id').eq('user_id', userId).in('phone', [phone, `+${phone}`]).limit(1)
  return data?.[0]?.id ? String(data[0].id) : null
}

/**
 * What an order costs: catalog and list prices, exchange rate, discount, VAT
 * and the delivery zone. The order, its preview in the dashboard, store orders
 * and accepted quotes all come through here, so they always agree.
 */
async function priceOrder(db: DB, s: CommerceSettings, input: CreateOrderInput) {
  const warnings: string[] = []
  if (!input.items?.length) throw new CommerceError('no_items', 'Add at least one item')
  if (input.items.length > 100) throw new CommerceError('too_many_items', 'At most 100 items per order')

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

  const pl = input.priceListsAllowed ? await resolvePriceList(db, input.userId, input.contactId, input.priceListId, productIds) : null

  const lines: Omit<OrderItemRow, 'id' | 'order_id' | 'line_total'>[] = []
  const stockMoves: { productId: string; delta: number }[] = []
  for (const it of input.items) {
    const qty = num(it.quantity) || 1
    const whole = Number.isInteger(qty)
    if (qty < 0 || qty > 100000) throw new CommerceError('invalid_quantity', 'Quantities must be whole numbers from 1')
    if (it.product_id) {
      const p = products.get(it.product_id)
      if (!p) throw new CommerceError('product_not_found', 'A product in this order no longer exists', 404, { product_id: it.product_id })
      if (!whole && input.reserveStock !== false) throw new CommerceError('invalid_quantity', 'Quantities must be whole numbers from 1', 400, { product_id: p.id })
      if (!p.is_active && input.reserveStock !== false) throw new CommerceError('product_inactive', `${p.name} is not available`, 409, { product_id: p.id, name: p.name })
      if (p.track_inventory && input.reserveStock !== false && p.stock_qty < qty) {
        throw new CommerceError('out_of_stock', `Only ${Math.max(0, p.stock_qty)} of ${p.name} in stock`, 409, { product_id: p.id, name: p.name, available: Math.max(0, p.stock_qty) })
      }
      let unit = it.unit_price !== undefined && it.unit_price !== '' && input.source !== 'chat' ? num(it.unit_price) : num(p.price)
      if (it.unit_price === undefined || it.unit_price === '' || input.source === 'chat') {
        if (pl) unit = listPrice(unit, { fixed: pl.fixed.get(p.id) ?? null, discountPct: qty >= (pl.list.min_quantity || 1) ? pl.list.discount_pct : 0, currency: p.currency })
        const converted = convert(unit, p.currency, currency, s)
        if (converted === null) throw new CommerceError('fx_rate_missing', `Add an exchange rate for ${p.currency} → ${currency} in Commerce settings`, 400, { from: p.currency, to: currency })
        unit = converted
      }
      lines.push({
        product_id: p.id, sku: p.sku, image_url: p.image_url, vat_rate: p.vat_rate === null ? null : num(p.vat_rate),
        ...(whole ? { name: p.name, quantity: qty, unit_price: roundMoney(unit, currency) } : wholeLine(p.name, qty, unit * qty, currency)),
      })
      if (p.track_inventory && input.reserveStock !== false) stockMoves.push({ productId: p.id, delta: -qty })
    } else {
      const name = String(it.name || '').trim().slice(0, 300)
      const unit = num(it.unit_price)
      if (!name) throw new CommerceError('item_name_required', 'Each custom item needs a name')
      if (!(unit >= 0)) throw new CommerceError('invalid_price', 'Invalid item price')
      lines.push({
        product_id: null, sku: it.sku ? String(it.sku).slice(0, 100) : null, image_url: null, vat_rate: it.vat_rate ?? null,
        ...(whole ? { name, quantity: qty, unit_price: roundMoney(unit, currency) } : wholeLine(name, qty, unit * qty, currency)),
      })
    }
  }

  const pricesIncludeVat = input.pricesIncludeVat ?? s.prices_include_vat
  const money = {
    lines: lines.map(l => ({ unitPrice: l.unit_price, quantity: l.quantity, vatRate: l.vat_rate })), currency, vatRate: s.vat_rate, pricesIncludeVat,
    discountPct: num(input.discountPct), discountTotal: input.discountTotal, vatTotal: input.vatTotal,
  }
  const goods = computeTotals(money)
  const discountPct = input.discountTotal === null || input.discountTotal === undefined
    ? Math.min(100, Math.max(0, num(input.discountPct)))
    : goods.subtotal > 0 ? Math.round(goods.discountTotal / goods.subtotal * 10000) / 100 : 0

  // Delivery fee: manual value, else the one of the address's zone. The zone is noted either way.
  const address: Address | null = input.address ? cleanAddress(input.address) : null
  let zone: ZoneLike | null = null
  const typedFee = input.deliveryFee !== null && input.deliveryFee !== undefined
  let deliveryFee = typedFee ? Math.max(0, num(input.deliveryFee)) : 0
  if (address) {
    const q = await quoteDelivery(db, input.userId, address, goods.subtotal - goods.discountTotal, currency, s)
    zone = q.zone
    if (!typedFee) {
      deliveryFee = q.fee
      if (q.rateMissing) warnings.push('delivery_rate_missing')
      else if (q.belowMinimum) warnings.push('below_minimum_order')
      else if (!q.zone && q.hasZones) warnings.push('outside_delivery_zones')
    }
  }
  const totals = computeTotals({ ...money, deliveryFee })

  const rate = rateFor(currency, s.base_currency, s.fx_rates)
  if (!rate) warnings.push('fx_rate_missing')
  const approvalNeeded = !!input.priceListsAllowed && needsDiscountApproval(discountPct, s.discount_approval_pct) && !input.canApprove
  return { lines, stockMoves, currency, rate, totals, discountPct, pricesIncludeVat, address, zone, priceListId: (pl?.list?.id as string) || null, approvalNeeded, warnings }
}

/** The totals `createOrder` would give, without creating anything (the New order dialog). */
export async function previewOrder(input: Omit<CreateOrderInput, 'customerPhone'> & { customerPhone?: string | null }) {
  const db = supabaseAdmin()
  const s = await getCommerceSettings(input.userId, db)
  const phone = String(input.customerPhone || '').replace(/[^0-9]/g, '')
  const p = await priceOrder(db, s, { ...input, customerPhone: phone, contactId: await resolveContact(db, input.userId, input.contactId, phone) })
  return {
    currency: p.currency, items: p.lines.map((l, i) => ({ name: l.name, quantity: l.quantity, unit_price: l.unit_price, line_total: p.totals.lines[i].lineTotal })),
    subtotal: p.totals.subtotal, discount_total: p.totals.discountTotal, vat_total: p.totals.vatTotal, delivery_fee: p.totals.deliveryFee, total: p.totals.total,
    prices_include_vat: p.pricesIncludeVat, zone: p.zone ? { id: p.zone.id, name: p.zone.name } : null, approval_needed: p.approvalNeeded, warnings: p.warnings,
  }
}

/** `existing` = this store order / quote already has its order, which is returned as it is. */
export async function createOrder(input: CreateOrderInput): Promise<{ order: OrderRow; items: OrderItemRow[]; warnings: string[]; existing?: boolean }> {
  const db = supabaseAdmin()
  const phone = String(input.customerPhone || '').replace(/[^0-9]/g, '')
  if (phone.length < 7 || phone.length > 15) throw new CommerceError('invalid_phone', 'Enter the customer phone number with the country code')
  const s = await getCommerceSettings(input.userId, db)
  const contactId = await resolveContact(db, input.userId, input.contactId, phone)
  const { lines, stockMoves, currency, rate, totals, discountPct, pricesIncludeVat, address, zone, priceListId, approvalNeeded, warnings } = await priceOrder(db, s, { ...input, contactId })
  if (input.expectedTotal !== null && input.expectedTotal !== undefined && roundMoney(num(input.expectedTotal), currency) !== totals.total) {
    throw new CommerceError('total_changed', 'The total changed meanwhile, check it before creating the order', 409, { total: totals.total, currency })
  }
  // Only the account's own number may be linked to the order.
  let instanceId = input.instanceId || null
  if (instanceId) {
    const { data } = await db.from('whatsapp_instances').select('id').eq('id', instanceId).eq('user_id', input.userId).maybeSingle()
    if (!data) instanceId = null
  }
  const lang: CommerceLang = normLang(input.language || s.default_language)

  const row: Record<string, unknown> = {
    user_id: input.userId, contact_id: contactId, instance_id: instanceId,
    customer_name: input.customerName ? String(input.customerName).slice(0, 200) : null, customer_phone: phone, language: lang,
    status: input.status || 'new', payment_status: 'unpaid', payment_method: input.paymentMethod || null, amount_paid: 0,
    currency, base_currency: s.base_currency, exchange_rate: rate || 0,
    subtotal: totals.subtotal, discount_pct: discountPct, discount_total: totals.discountTotal, vat_rate: s.vat_rate,
    prices_include_vat: pricesIncludeVat, vat_total: totals.vatTotal, delivery_fee: totals.deliveryFee, total: totals.total,
    address, delivery_zone_id: zone?.id || input.deliveryZoneId || null, awaiting: !address && input.awaitAddress ? 'address' : null,
    notes: input.notes ? String(input.notes).slice(0, 2000) : null, source: input.source,
    external_source: input.externalSource || null, external_id: input.externalId || null,
    price_list_id: priceListId, subscription_id: input.subscriptionId || null,
    approval_status: approvalNeeded ? 'pending' : 'not_required', created_by: input.actorId || null,
    ...(input.quiet ? { quiet: true } : {}),
  }

  let order: OrderRow | null = null
  for (let attempt = 0; attempt < 6 && !order; attempt++) {
    const number = await nextNumber(db, input.userId) + attempt
    const { data, error } = await db.from('commerce_orders').insert({ ...row, number, payment_reference: makePaymentReference(number) }).select('*').maybeSingle()
    if (!error && data) { order = data as OrderRow; break }
    if (row.quiet && isMissingDbObjectNamed(error, 'quiet')) { delete row.quiet; continue }
    if (error && error.code !== '23505') throw error
    // The same store order (or quote) arriving twice at once: one order.
    const same = input.externalSource && input.externalId ? await findExternalOrder(input.userId, input.externalSource, input.externalId) : null
    if (same) return { order: same, items: (await getOrder(db, input.userId, same.id))?.items || [], warnings: [], existing: true }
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
  await orderChanged(order, 'created')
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

/** `patch` plus the totals and the payment status that follow from it. The discount amount stays unless the patch changes it. */
function withTotals(order: OrderRow, items: OrderItemRow[], patch: Partial<OrderRow>): Partial<OrderRow> {
  const merged = { ...order, ...patch }
  const totals = computeTotals({
    lines: items.map(i => ({ unitPrice: num(i.unit_price), quantity: i.quantity, vatRate: i.vat_rate === null ? null : num(i.vat_rate) })),
    currency: merged.currency, vatRate: num(merged.vat_rate), pricesIncludeVat: merged.prices_include_vat, discountTotal: num(merged.discount_total), deliveryFee: num(merged.delivery_fee),
  })
  const ps = paymentStatusFor(num(order.amount_paid), totals.total, order.currency)
  return {
    ...patch, subtotal: totals.subtotal, discount_total: totals.discountTotal, vat_total: totals.vatTotal, delivery_fee: totals.deliveryFee, total: totals.total,
    payment_status: order.payment_status === 'refunded' ? 'refunded' : ps === 'unpaid' && order.payment_status === 'pending' ? 'pending' : ps,
    updated_at: new Date().toISOString(),
  }
}

const conflict = () => new CommerceError('conflict', 'The order changed meanwhile, reload it', 409)

/**
 * Updates an order from its current amounts. The update only lands while total
 * and amount paid are the ones it was calculated from, so a payment recorded
 * at the same moment is never overwritten. `make` returning null stops it.
 */
async function updateAmounts(db: DB, order: OrderRow, make: (current: OrderRow) => Partial<OrderRow> | null): Promise<{ before: OrderRow; order: OrderRow } | null> {
  let before = order
  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt) {
      const { data, error } = await db.from('commerce_orders').select('*').eq('id', order.id).eq('user_id', order.user_id).maybeSingle()
      if (error) throw error
      if (!data) break
      before = data as OrderRow
    }
    const patch = make(before)
    if (!patch) return null
    // However it came to be paid in full, that is the moment.
    if (patch.payment_status === 'paid' && before.payment_status !== 'paid' && !before.paid_at && !RESTOCK_STATUSES.includes(before.status)) patch.paid_at = new Date().toISOString()
    const { data, error } = await db.from('commerce_orders').update(patch).eq('id', order.id).eq('user_id', order.user_id)
      .eq('total', before.total).eq('amount_paid', before.amount_paid).eq('approval_status', before.approval_status).select('*').maybeSingle()
    if (error) throw error
    if (data) return { before, order: data as OrderRow }
  }
  throw conflict()
}

/**
 * Keeps the installment plan in line with what the order still owes, after a
 * payment, a new total or a new status: nothing stays due on an order that is
 * paid, closed or refunded, and money from outside the plan covers its earliest
 * installments. `paid` = the installment this payment was made for. Returns
 * what each installment that is still due asks for.
 */
export async function settleInstallments(db: DB, order: OrderRow, paid?: { id: string; paymentId: string | null; amount: number; leftBefore: number }): Promise<Map<string, number>> {
  const { data, error } = await db.from('commerce_installments').select('id, amount').eq('order_id', order.id).eq('user_id', order.user_id).eq('status', 'due').order('seq')
  if (error) throw error
  let due = (data || []).map(i => ({ id: String(i.id), amount: num(i.amount) }))
  if (!due.length) return new Map()
  const now = new Date().toISOString()
  const close = async (ids: string[], patch: Record<string, unknown>) => {
    const { error: e } = await db.from('commerce_installments').update({ ...patch, updated_at: now }).in('id', ids).eq('status', 'due')
    if (e) throw e
  }
  if (RESTOCK_STATUSES.includes(order.status) || order.payment_status === 'refunded') {
    await close(due.map(i => i.id), { status: 'cancelled' })
    return new Map()
  }
  if (paid) {
    const asked = openInstallments(due.map(i => i.amount), paid.leftBefore, order.currency)[due.findIndex(i => i.id === paid.id)]
    if (asked !== undefined && paid.amount >= asked) {
      await close([paid.id], { status: 'paid', paid_at: now, payment_id: paid.paymentId })
      due = due.filter(i => i.id !== paid.id)
    }
  }
  const open = openInstallments(due.map(i => i.amount), num(order.total) - num(order.amount_paid), order.currency)
  const covered = due.filter((_, i) => open[i] <= 0).map(i => i.id)
  if (covered.length) await close(covered, { status: 'paid', paid_at: now })
  return new Map(due.map((i, n) => [i.id, open[n]] as const).filter(([, asks]) => asks > 0))
}

/** After the order itself is saved: its installments, payment links nobody should use any more, and the modules that follow it. A failure here must not undo or repeat the change. */
async function afterChange(db: DB, order: OrderRow, reason: OrderChange, paid?: Parameters<typeof settleInstallments>[2]) {
  try { await settleInstallments(db, order, paid) } catch (e) { console.error('[commerce] installments:', (e as Error)?.message) }
  if (RESTOCK_STATUSES.includes(order.status) || ['paid', 'refunded'].includes(order.payment_status)) {
    try { await (await import('./payments')).closeOpenPayments(db, order) } catch (e) { console.error('[commerce] open payments:', (e as Error)?.message) }
  }
  await orderChanged(order, reason)
}

const becamePaid = (before: OrderRow, after: OrderRow) => before.payment_status !== 'paid' && after.payment_status === 'paid' && !RESTOCK_STATUSES.includes(after.status)

/**
 * Once an order is paid in full, whatever the way (provider, cash of a courier,
 * receipt, by hand, a fee taken off): the shop's notice, the customer's points,
 * coupon and review request, and order.paid for Zapier / Make. Call it only for
 * the change that made it paid (becamePaid).
 */
async function paidInFull(order: OrderRow, p: { method?: string | null; notify?: boolean; followUps?: FollowUps } = {}) {
  const paid = formatMoney(num(order.amount_paid), order.currency, 'en')
  await notifyAccount(order.user_id, {
    code: 'commerce_order_paid', type: 'success', title: `Order #${order.number} paid`, body: paid,
    orderId: order.id, link: `/dashboard/commerce/orders/${order.id}`, params: { number: order.number, total: paid, method: p.method || order.payment_method || '—' },
  })
  await purchaseFollowUps(order, p)
  await import('@/lib/automation-hooks/emit').then(m => m.emitOrderPaid(order.user_id, order)).catch(() => {})
}

/** Sets the delivery address (dashboard, or a location shared in the chat) and the zone's fee. */
export async function setOrderAddress(userId: string, orderId: string, address: Address, opts: { actorId?: string | null; manualFee?: number | null } = {}) {
  const db = supabaseAdmin()
  const found = await getOrder(db, userId, orderId)
  if (!found) throw new CommerceError('not_found', 'Order not found', 404)
  const s = await getCommerceSettings(userId, db)
  const clean = cleanAddress(address)
  if (!clean) throw new CommerceError('invalid_address', 'Enter an address or a location')
  // Fees are typed the way the store counts VAT; an order that counts it the other way (an accepted quote) must cost the customer the same.
  const vat = 1 + num(found.order.vat_rate) / 100
  const asOrder = (fee: number) => found.order.prices_include_vat === s.prices_include_vat ? fee : s.prices_include_vat ? fee / vat : fee * vat
  let zoneId: string | null = null
  let fee = num(found.order.delivery_fee)
  const typedFee = opts.manualFee !== null && opts.manualFee !== undefined
  const q = await quoteDelivery(db, userId, clean, num(found.order.subtotal) - num(found.order.discount_total), found.order.currency, s)
  if (q.zone) zoneId = q.zone.id
  const outside = !q.zone && q.hasZones
  const rateMissing = !typedFee && q.rateMissing // the fee stays as it was until somebody enters it
  if (typedFee) fee = asOrder(Math.max(0, num(opts.manualFee)))
  else if (q.zone && !q.rateMissing) fee = asOrder(q.fee)
  const { before, order } = (await updateAmounts(db, found.order, cur => withTotals(cur, found.items, { address: clean, delivery_zone_id: zoneId, delivery_fee: fee, awaiting: null })))!
  await logEvent(db, order, 'address', { actorId: opts.actorId, details: { address: clean, zone_id: zoneId, fee: num(order.delivery_fee), outside, ...(rateMissing ? { rate_missing: true } : {}) } })
  await afterChange(db, order, 'address')
  if (becamePaid(before, order)) await paidInFull(order)
  return { order, items: found.items, zoneId, outside, rateMissing, zoneName: zoneId ? await zoneName(db, zoneId) : null }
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
  assertNotOnHold(order)
  const r = await sendText({ userId, phone: String(order.customer_phone || ''), text: orderSummaryText(order, items), instanceId: order.instance_id, contactId: order.contact_id, sentBy: actorId || undefined })
  await logEvent(db, order, 'notification', { to: 'summary', actorId, details: { ok: r.ok, error: r.error || null } })
  return r
}

/** Nothing goes to the customer and nothing is paid while a large discount is undecided (see approvalHold). */
export function assertNotOnHold(order: Pick<OrderRow, 'status' | 'approval_status'>) {
  const hold = approvalHold(order)
  if (hold === 'approval_pending') throw new CommerceError(hold, 'This order’s discount is waiting for a manager’s approval', 409)
  if (hold) throw new CommerceError(hold, 'This order’s discount was rejected. Continue at the full price or cancel the order', 409)
}

export interface StatusChange {
  to: OrderStatus
  actorId?: string | null
  /** false = the change sends the customer nothing. */
  notify?: boolean
  tracking?: string | null
  note?: string | null
  /** Skips the usual order of the steps (a store decides about its own orders); the steps jumped over are dated too. */
  force?: boolean
  followUps?: FollowUps
}

/** Moves an order to a new status: timestamps, stock, timeline, and the customer's WhatsApp message. */
export async function updateOrderStatus(userId: string, orderId: string, change: StatusChange) {
  const db = supabaseAdmin()
  const found = await getOrder(db, userId, orderId)
  if (!found) throw new CommerceError('not_found', 'Order not found', 404)
  const { order, items } = found
  if (!change.force && !canTransition(order.status, change.to)) {
    throw new CommerceError('invalid_transition', `An order that is ${order.status} cannot become ${change.to}`, 409, { from: order.status, to: change.to })
  }
  if (!RESTOCK_STATUSES.includes(change.to)) assertNotOnHold(order)
  const now = new Date().toISOString()
  const patch: Record<string, unknown> = { status: change.to, updated_at: now }
  const tsCol = STATUS_TIMESTAMP[change.to]
  if (tsCol && !(change.to === 'paid' && order.paid_at)) patch[tsCol] = now
  if (change.force && (change.to === 'shipped' || change.to === 'delivered')) {
    if (!order.confirmed_at) patch.confirmed_at = now
    if (!order.shipped_at) patch.shipped_at = now
  }
  if (change.to === 'paid' && order.payment_status !== 'paid') { patch.payment_status = 'paid'; patch.amount_paid = order.total }
  if (change.to === 'returned' && order.payment_status === 'paid') patch.payment_status = 'refunded'
  if (order.awaiting && AWAITS_NOTHING.includes(change.to)) patch.awaiting = null // a location sent later is not about this order
  if (RESTOCK_STATUSES.includes(change.to) && order.approval_status === 'pending') patch.approval_status = 'not_required' // nothing left to decide
  // Compare-and-set on the status: two clicks / a webhook race change it once.
  const { data: updated, error } = await db.from('commerce_orders').update(patch).eq('id', order.id).eq('user_id', userId).eq('status', order.status).select('*').maybeSingle()
  if (error) throw error
  if (!updated) throw conflict()
  const saved = updated as OrderRow

  if (RESTOCK_STATUSES.includes(change.to) && order.source !== 'external' && !order.external_source) {
    await adjustStock(db, userId, items.filter(i => i.product_id).map(i => ({ productId: i.product_id!, delta: i.quantity })))
  }
  await logEvent(db, saved, 'status', { from: order.status, to: change.to, actorId: change.actorId, details: change.note ? { note: String(change.note).slice(0, 500) } : {} })
  await afterChange(db, saved, 'status')
  // An order closed while its discount was undecided was never announced to the customer.
  if (change.to !== 'new' && change.notify !== false && !approvalHold(order)) await notifyStatus(saved, change.tracking, change.actorId)
  if (becamePaid(order, saved)) await paidInFull(saved, change)
  return saved
}

/** CRM growth of a paid order: points, coupons, referrals, review request, cart recovery (lib/growth/purchase.ts). Once per order. */
async function purchaseFollowUps(order: OrderRow, opts: { notify?: boolean; followUps?: FollowUps }) {
  try {
    await (await import('@/lib/growth/purchase')).recordPurchase({
      userId: order.user_id, phone: order.customer_phone || '', name: order.customer_name, amount: num(order.total), currency: order.currency,
      orderRef: order.external_source && order.external_id ? `${order.external_source}:${order.external_id}` : `commerce:${order.id}`, source: 'commerce',
      followUps: opts.followUps || (opts.notify === false ? 'count' : 'all'),
    })
  } catch (e) { console.error('[commerce] growth purchase hook:', (e as Error)?.message) }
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
  /** false = the customer gets no message about it. */
  notify?: boolean
  followUps?: FollowUps
}

/**
 * Records money received for an order (webhook, manual entry, matched receipt).
 * Idempotent per payment row: a payment already marked paid is not counted
 * twice. A fully paid order in new / confirmed moves to `paid` (customer
 * notified); an order paid later, e.g. in cash on delivery, keeps its status.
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
    const { data: flipped, error } = await db.from('commerce_payments').update({ status: 'paid', paid_at: now, updated_at: now, ...(p.raw ? { raw: p.raw } : {}) })
      .eq('id', paymentId).eq('user_id', userId).neq('status', 'paid').select('id').maybeSingle()
    if (error) throw error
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

  let change: { before: OrderRow; order: OrderRow }
  try {
    change = (await updateAmounts(db, found.order, cur => {
      const paid = roundMoney(num(cur.amount_paid) + amount, cur.currency)
      const status = paymentStatusFor(paid, num(cur.total), cur.currency)
      return { amount_paid: paid, payment_status: status, payment_method: p.method || cur.payment_method, updated_at: now, ...(status === 'paid' && !cur.paid_at && !RESTOCK_STATUSES.includes(cur.status) ? { paid_at: now } : {}) }
    }))!
  } catch (e) {
    // Not counted on the order: take the payment back, so that a retry counts it.
    if (p.paymentId) await db.from('commerce_payments').update({ status: 'pending', paid_at: null, updated_at: now }).eq('id', p.paymentId).eq('user_id', userId)
    else if (paymentId) await db.from('commerce_payments').delete().eq('id', paymentId).eq('user_id', userId)
    throw e
  }
  const { before } = change
  let { order } = change
  await logEvent(db, order, 'payment', { to: order.payment_status, actorId: p.actorId, details: { amount, provider: p.provider, method: p.method || null, payment_id: paymentId } })
  await afterChange(db, order, 'payment', p.installmentId ? { id: p.installmentId, paymentId, amount, leftBefore: num(before.total) - num(before.amount_paid) } : undefined)

  if (order.payment_status === 'paid' && (order.status === 'new' || order.status === 'confirmed')) {
    try { order = await updateOrderStatus(userId, order.id, { to: 'paid', actorId: p.actorId, notify: p.notify }) } catch { /* e.g. approval pending: the payment is recorded, the status stays */ }
  }
  if (becamePaid(before, order)) await paidInFull(order, { ...p, method: p.method || p.provider })
  else if (!p.actorId && (before.payment_status === 'paid' || RESTOCK_STATUSES.includes(order.status))) {
    // The customer used an old link, or paid twice. The shop decides about a refund.
    const extra = formatMoney(amount, order.currency, 'en')
    await notifyAccount(userId, {
      code: 'commerce_payment_extra', type: 'warning', title: `Order #${order.number}: payment to check`, body: `${extra} arrived although the order was already paid or closed.`,
      orderId: order.id, link: `/dashboard/commerce/orders/${order.id}`, params: { number: order.number, amount: extra },
    })
  }
  return { order, counted: true }
}

/**
 * Another amount for a payment that was already counted (a courier typed 10
 * instead of 100): the same payment, never a second one. Nothing left takes it
 * back; none recorded yet records it.
 */
export async function correctPayment(userId: string, p: PaymentRecord & { providerRef: string }): Promise<void> {
  const db = supabaseAdmin()
  const { data: payment, error } = await db.from('commerce_payments').select('id, order_id, amount').eq('user_id', userId)
    .eq('provider', p.provider).eq('provider_ref', p.providerRef).eq('status', 'paid').maybeSingle()
  if (error) throw error
  if (!payment) { if (num(p.amount) > 0) await recordPayment(userId, p); return }
  if (!(num(p.amount) > 0)) { await reversePayment(userId, p); return }
  const found = await getOrder(db, userId, String(payment.order_id))
  if (!found) return
  const was = num(payment.amount)
  const amount = roundMoney(num(p.amount), found.order.currency)
  if (amount === was) return
  const now = new Date().toISOString()
  const { data: claimed, error: e } = await db.from('commerce_payments').update({ amount, updated_at: now }).eq('id', payment.id).eq('user_id', userId).eq('status', 'paid').eq('amount', payment.amount).select('id').maybeSingle()
  if (e) throw e
  if (!claimed) throw conflict()
  let change: { before: OrderRow; order: OrderRow }
  try {
    change = (await updateAmounts(db, found.order, cur => {
      const paid = Math.max(0, roundMoney(num(cur.amount_paid) + amount - was, cur.currency))
      const status = cur.payment_status === 'refunded' ? 'refunded' : paymentStatusFor(paid, num(cur.total), cur.currency)
      return { amount_paid: paid, payment_status: status, updated_at: now, ...(status === 'paid' ? {} : { paid_at: null, ...(cur.status === 'paid' ? { status: 'confirmed' as const } : {}) }) }
    }))!
  } catch (err) {
    await db.from('commerce_payments').update({ amount: payment.amount }).eq('id', payment.id).eq('user_id', userId)
    throw err
  }
  const { before, order } = change
  await logEvent(db, order, 'payment', { to: order.payment_status, actorId: p.actorId, details: { amount, provider: p.provider, method: p.method || null, payment_id: payment.id, corrected_from: was } })
  await afterChange(db, order, 'payment')
  if (becamePaid(before, order)) await paidInFull(order, { ...p, method: p.method || p.provider })
}

/** Takes back a payment recorded by mistake (a receipt matched to the wrong order). Null when there is none, or it was taken back before. */
export async function reversePayment(userId: string, p: { provider: string; providerRef: string; actorId?: string | null }): Promise<OrderRow | null> {
  const db = supabaseAdmin()
  const now = new Date().toISOString()
  // Without its reference, so that the same receipt can pay this order again.
  const { data: payment, error } = await db.from('commerce_payments').update({ status: 'cancelled', provider_ref: null, paid_at: null, updated_at: now })
    .eq('user_id', userId).eq('provider', p.provider).eq('provider_ref', p.providerRef).eq('status', 'paid').select('id, order_id, amount').maybeSingle()
  if (error) throw error
  if (!payment) return null
  let order: OrderRow
  try {
    const found = await getOrder(db, userId, String(payment.order_id))
    if (!found) return null
    order = (await updateAmounts(db, found.order, cur => {
      const paid = Math.max(0, roundMoney(num(cur.amount_paid) - num(payment.amount), cur.currency))
      const status = cur.payment_status === 'refunded' ? 'refunded' : paymentStatusFor(paid, num(cur.total), cur.currency)
      return { amount_paid: paid, payment_status: status, updated_at: now, ...(status === 'paid' ? {} : { paid_at: null, ...(cur.status === 'paid' ? { status: 'confirmed' as const } : {}) }) }
    }))!.order
  } catch (e) {
    await db.from('commerce_payments').update({ status: 'paid', provider_ref: p.providerRef, paid_at: now }).eq('id', payment.id).eq('user_id', userId)
    throw e
  }
  await db.from('commerce_installments').update({ status: 'due', paid_at: null, payment_id: null, updated_at: now }).eq('user_id', userId).eq('payment_id', payment.id)
  await logEvent(db, order, 'payment', { to: order.payment_status, actorId: p.actorId, details: { amount: -num(payment.amount), provider: p.provider, payment_id: payment.id, reversed: true } })
  await afterChange(db, order, 'payment')
  return order
}

/**
 * Approves or rejects a pending large discount (owner or team admin). Rejecting
 * takes the discount off and leaves the order on hold until somebody continues
 * at the full price (continueAtFullPrice) or cancels it.
 */
export async function decideApproval(userId: string, orderId: string, approve: boolean, actorId: string) {
  const db = supabaseAdmin()
  const found = await getOrder(db, userId, orderId)
  if (!found) throw new CommerceError('not_found', 'Order not found', 404)
  const now = new Date().toISOString()
  const decision = { approved_by: actorId, approved_at: now, updated_at: now }
  const change = await updateAmounts(db, found.order, cur => cur.approval_status !== 'pending' ? null
    : approve ? { ...decision, approval_status: 'approved' } : withTotals(cur, found.items, { ...decision, approval_status: 'rejected', discount_pct: 0, discount_total: 0 }))
  if (!change) throw new CommerceError('not_pending', 'This order is not waiting for approval', 409)
  const { before, order } = change
  await logEvent(db, order, 'approval', { to: order.approval_status, actorId, details: approve ? {} : { discount_pct: num(before.discount_pct), from_total: num(before.total), total: num(order.total) } })
  if (!approve) await afterChange(db, order, 'total')
  return order
}

/** Goes on with an order whose discount was rejected, without that discount. */
export async function continueAtFullPrice(userId: string, orderId: string, actorId: string) {
  const db = supabaseAdmin()
  const found = await getOrder(db, userId, orderId)
  if (!found) throw new CommerceError('not_found', 'Order not found', 404)
  const change = await updateAmounts(db, found.order, cur => approvalHold(cur) !== 'approval_rejected' ? null
    : withTotals(cur, found.items, { approval_status: 'not_required', discount_pct: 0, discount_total: 0 }))
  if (!change) throw new CommerceError('not_rejected', 'This order’s discount was not rejected', 409)
  await logEvent(db, change.order, 'full_price', { actorId, details: { total: num(change.order.total) } })
  await afterChange(db, change.order, 'total')
  return change.order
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
  status?: string
  payment_status?: string
  items: { external_product_id?: string; name: string; sku?: string | null; unit_price: number; quantity: number }[]
  delivery_fee?: number
  discount_total?: number
  address?: Address | null
  notes?: string | null
}

/** The order made from a store's own order (or an accepted quote), if there is one. */
export async function findExternalOrder(userId: string, source: string, externalId: string): Promise<OrderRow | null> {
  const { data, error } = await supabaseAdmin().from('commerce_orders').select('*').eq('user_id', userId).eq('external_source', source).eq('external_id', externalId).maybeSingle()
  if (error) throw error
  return data as OrderRow | null
}

/**
 * Store connectors: creates the order once (keyed on source + external_id),
 * later calls only move its status / payment. No stock is reserved (the store
 * owns the stock). The customer gets no message about it, now or later, unless
 * the call says `notify`: a store that copies its old orders must not write to
 * everybody who ever bought. An order that was already paid when it was copied
 * earns no points either.
 */
export async function upsertExternalOrder(userId: string, source: string, o: ExternalOrderInput, opts: { notify?: boolean; actorId?: string | null } = {}): Promise<{ order: OrderRow; created: boolean; warnings: string[] }> {
  const db = supabaseAdmin()
  const extId = String(o.external_id || '').slice(0, 200)
  if (!extId) throw new CommerceError('external_id_required', 'external_id required')
  const notify = opts.notify === true
  const warnings: string[] = []
  let order = await findExternalOrder(userId, source, extId)
  let created = false
  if (!order) {
    // Map external product ids to catalog rows of the same source (for reports / stock alerts).
    const extProductIds = o.items.map(i => i.external_product_id).filter((x): x is string => !!x)
    const map = new Map<string, string>()
    if (extProductIds.length) {
      const { data } = await db.from('commerce_products').select('id, external_id').eq('user_id', userId).eq('external_source', source).in('external_id', extProductIds)
      for (const r of data || []) map.set(String(r.external_id), String(r.id))
    }
    const r = await createOrder({
      userId, actorId: opts.actorId, customerPhone: o.customer_phone, customerName: o.customer_name, currency: o.currency, source: 'external',
      externalSource: source, externalId: extId, address: o.address || null, deliveryFee: o.delivery_fee ?? 0, discountTotal: num(o.discount_total),
      notes: o.notes, reserveStock: false, quiet: !notify,
      items: o.items.map(i => ({ product_id: i.external_product_id && map.get(i.external_product_id) ? map.get(i.external_product_id)! : null, name: i.name, sku: i.sku, unit_price: i.unit_price, quantity: i.quantity })),
    })
    order = r.order
    created = !r.existing
    warnings.push(...r.warnings)
  } else if (notify && order.quiet) {
    const { data } = await db.from('commerce_orders').update({ quiet: false }).eq('id', order.id).eq('user_id', userId).select('*').maybeSingle()
    if (data) order = data as OrderRow
  }

  const to = (ORDER_STATUSES as readonly string[]).includes(String(o.status)) ? o.status as OrderStatus : null
  if (o.status && !to) warnings.push('unknown_status')
  const payment = o.payment_status && ['unpaid', 'paid', 'refunded'].includes(o.payment_status) ? o.payment_status : null
  if (o.payment_status && !payment) warnings.push('unknown_payment_status')
  const followUps: FollowUps = notify ? 'all' : created ? 'carts' : 'count'
  const step = to && to !== 'new' && to !== 'paid' ? to : null

  // The payment first: an order the store calls both paid and shipped must not stop at "paid".
  if ((payment === 'paid' || to === 'paid') && !['paid', 'refunded'].includes(order.payment_status)) {
    const left = num(order.total) - num(order.amount_paid)
    const next = ['new', 'confirmed'].includes(order.status) ? 'paid' : order.status
    if (left > 0) {
      order = (await recordPayment(userId, {
        orderId: order.id, amount: left, provider: source, providerRef: `${source}:${extId}${num(order.amount_paid) > 0 ? `:${order.amount_paid}` : ''}`,
        notify: notify && !(step && canStoreMove(next, step)), followUps,
      })).order
    } else if (canStoreMove(order.status, 'paid')) order = await updateOrderStatus(userId, order.id, { to: 'paid', notify, followUps })
  }
  if (payment === 'refunded' && order.payment_status !== 'refunded') order = await markRefunded(db, order, source)
  if (step && canStoreMove(order.status, step)) order = await updateOrderStatus(userId, order.id, { to: step, force: true, notify, followUps })

  // "Paid" already includes new and confirmed; anything else the store asked for and did not get is said.
  if (to && order.status !== to && !(order.status === 'paid' && (to === 'new' || to === 'confirmed'))) warnings.push('status_not_moved')
  return { order, created, warnings }
}

/** The store gave the money back: the order and the payments that came from this store say so, and nothing more is asked for. */
async function markRefunded(db: DB, order: OrderRow, source: string): Promise<OrderRow> {
  const now = new Date().toISOString()
  const { data, error } = await db.from('commerce_orders').update({ payment_status: 'refunded', updated_at: now }).eq('id', order.id).eq('user_id', order.user_id).select('*').maybeSingle()
  if (error) throw error
  if (!data) throw conflict()
  const { error: payError } = await db.from('commerce_payments').update({ status: 'refunded', updated_at: now }).eq('order_id', order.id).eq('user_id', order.user_id).eq('provider', source).eq('status', 'paid')
  if (payError) throw payError
  await logEvent(db, data as OrderRow, 'payment', { to: 'refunded', details: { provider: source } })
  await afterChange(db, data as OrderRow, 'payment')
  return data as OrderRow
}
