// Connector runtime (server-only): inbound webhook events, initial import,
// WhatsApp notifications, COD confirmation, carts, shipment tracking,
// invoices and CRM sync. Called by the API routes and the cron runner.
import { supabaseAdmin } from '../supabase'
import { checkPlanLimit } from '../middleware'
import { smartSend, smartSendWAWeb, resolveProvider } from '../wa-smart-send'
import { getProvider } from './registry'
import {
  ACCOUNTING_CONNECTORS, CRM_CONNECTORS, SHIPPING_CONNECTORS, STORE_CONNECTORS, anyConnector,
} from './providers'
import {
  type ConnectionRow, type Db, categoryAllowed, contextFor, encryptCredentials, errorCode, errorText, integrationGate, logEvent, markError, markWorking,
  failClaim, finishClaim,
  upsertContactFromCustomer, upsertRecord,
} from './server'
import {
  type MsgLang, type NotifyKey, NOTIFY_SHIPMENT_STAGES, SHIPMENT_STATUS_TEXT, buildMessage, formatMoney, isNotifyOn, pickLang,
} from './messages'
import { orderInvoiceLines, orderTaxRate, totalDiffers } from './invoice'
import { isFinalFailure } from '../message-logs/reasons'
import type { KindMessage } from '../wa-message-kinds'
import type {
  InboundEvent, InvoiceRequest, InvoiceResult, NormalizedCart, NormalizedCustomer, NormalizedDeal, NormalizedOrder,
  OrderStage, Page, ShipmentRequest, TrackingResult,
} from './types'
import { ConnectorError } from './types'
import { codOrderChangedInStore } from './cod-hook'
import { isoDate } from './util'
import { timeShare } from '../take-turns'
import type { ContactSource } from '../crm/core'
import { isHiddenNumber, isPlaceholderPhone } from '../channels/types'
import { runWixQueue } from '@/lib/wix-notify'

/* eslint-disable @typescript-eslint/no-explicit-any */
export const appBaseUrl = () => (process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com').replace(/\/+$/, '')

/** 'error' = the provider refused WABEK's keys: what it sends is still handled, and the keys are tried again every hour. */
const ACTIVE = ['connected', 'error']

// ── Plan check for background work (cached briefly per account) ──────────
const gateCache = new Map<string, { at: number; gate: Awaited<ReturnType<typeof integrationGate>> }>()
/** Whether the account's plan still includes this connection's category (downgrades stop background work). */
export async function planAllows(db: Db, row: Pick<ConnectionRow, 'user_id' | 'category' | 'import_only'>): Promise<boolean> {
  return (await planSays(db, row)) === true
}
/** null: the plan could not be read just now. */
async function planSays(db: Db, row: Pick<ConnectionRow, 'user_id' | 'category' | 'import_only'>): Promise<boolean | null> {
  let hit = gateCache.get(row.user_id)
  if (!hit || Date.now() - hit.at > 60_000) {
    try { hit = { at: Date.now(), gate: await integrationGate(row.user_id, db) } } catch { return null }
    gateCache.set(row.user_id, hit)
    if (gateCache.size > 500) gateCache.clear()
  }
  if (row.import_only) return false
  return categoryAllowed(hit.gate, row.category)
}

// ── WhatsApp send ───────────────────────────────────────────────────────────
export async function sendWhatsApp(db: Db, userId: string, phone: string, text: string, instanceId?: string | null, messageKind?: KindMessage): Promise<{ ok: boolean; error?: string }> {
  const to = String(phone || '').replace(/\D/g, '')
  if (to.length < 8) return { ok: false, error: 'no_phone' }
  const { data: instances } = await db.from('whatsapp_instances').select('*').eq('user_id', userId).order('created_at', { ascending: true })
  const instance = (instanceId && instances?.find(i => i.id === instanceId && i.status === 'connected'))
    || instances?.find(i => i.status === 'connected' && i.is_default)
    || instances?.find(i => i.status === 'connected')
  if (!instance) return { ok: false, error: 'no_connected_number' }
  const r = resolveProvider(instance) === 'wa_web'
    ? await smartSendWAWeb({ userId, instanceId: instance.id, to, text, source: 'notification' })
    : await smartSend({ userId, instanceId: instance.id, phoneNumberId: instance.phone_number_id, accessToken: instance.access_token, to, text, forceTemplate: false, source: 'notification', messageKind })
  return r.error ? { ok: false, error: String(r.error) } : { ok: true }
}

async function accountLang(db: Db, row: ConnectionRow): Promise<MsgLang> {
  if (row.settings?.language && row.settings.language !== 'auto') return pickLang(row.settings.language)
  const { data } = await db.from('users').select('language').eq('id', row.user_id).maybeSingle()
  return pickLang((data as any)?.language, 'ar')
}

/** What an approved template says for a message: the values of MESSAGE_KINDS in their order. */
function kindOf(key: NotifyKey, v: Record<string, string>): KindMessage {
  const link = v.tracking_url || v.tracking_number
  switch (key) {
    case 'order_created': return { kind: 'stores_order_received', params: [v.customer_name, v.order_number, v.total, v.store_name] }
    case 'order_shipped': return { kind: 'stores_order_shipped', params: [v.customer_name, v.order_number, link, v.store_name] }
    case 'order_delivered': return { kind: 'stores_order_delivered', params: [v.customer_name, v.order_number, v.store_name] }
    case 'order_cancelled': return { kind: 'stores_order_cancelled', params: [v.customer_name, v.order_number, v.store_name] }
    case 'shipment_update': return { kind: 'stores_shipment_update', params: [v.customer_name, v.order_number || v.tracking_number, v.status, link] }
    case 'abandoned_cart': return { kind: 'stores_cart', params: [v.customer_name, v.store_name, v.checkout_url] }
  }
}

/**
 * Send one notification once (dedupe key), logging the outcome. 'later' = not
 * sent because of something that passes (no number connected, a send that timed out …).
 */
async function notify(db: Db, row: ConnectionRow, key: NotifyKey, phone: string, vars: Record<string, string>, dedupe: string, externalId?: string): Promise<'sent' | 'no' | 'later'> {
  if (!isNotifyOn(row.settings, key)) return 'no'
  if (!phone) {
    await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'notify', event: key, status: 'skipped', externalId, detail: 'no_phone' })
    return 'no'
  }
  const dedupeKey = `${row.id}:${dedupe}:${key}`
  const claimed = await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'notify', event: key, externalId, detail: `to ${phone}`, dedupeKey })
  if (!claimed) return 'no'
  const lang = await accountLang(db, row)
  const text = buildMessage(key, lang, vars, row.settings?.templates)
  const r = await sendWhatsApp(db, row.user_id, phone, text, row.settings?.instance_id, kindOf(key, vars))
  if (r.ok) return 'sent'
  const error = r.error || 'failed'
  await failClaim(db, dedupeKey, error)
  return error !== 'no_phone' && !isFinalFailure(error) ? 'later' : 'no'
}

// ── Orders ──────────────────────────────────────────────────────────────────
function orderVars(row: ConnectionRow, o: NormalizedOrder, lang: MsgLang): Record<string, string> {
  return {
    customer_name: (o.customer.firstName || o.customer.name || '').split(' ')[0],
    order_number: o.number ? (o.number.startsWith('#') ? o.number : `#${o.number}`) : '',
    total: o.total?.amount ? formatMoney(o.total.amount, o.total.currency, lang) : '',
    store_name: row.display_name || getProvider(row.provider)?.name || '',
    order_url: o.orderUrl || '',
    tracking_number: o.trackingNumber || '',
    tracking_url: o.trackingUrl || '',
    carrier: o.carrier || '',
  }
}

const contactLimitChecker = (userId: string) => {
  let allowed: boolean | null = null
  return async () => {
    if (allowed === false) return false
    const r = await checkPlanLimit(userId, 'contacts')
    allowed = r.allowed
    return r.allowed
  }
}

/** The source of a contact that comes from a connection. */
const sourceOf = (row: ConnectionRow): { source: ContactSource; sourceDetail: Record<string, string> } =>
  getProvider(row.provider)?.category === 'store' ? { source: 'store', sourceDetail: { store: row.provider } } : { source: 'import', sourceDetail: { from: row.provider } }

async function contactFor(db: Db, row: ConnectionRow, c: NormalizedCustomer, checkLimit: () => Promise<boolean>, bulk = false): Promise<string | null> {
  if (row.settings?.sync_contacts === false || !c.phone) return null
  try {
    return await upsertContactFromCustomer(db, row.user_id, { phone: c.phone, name: c.name, email: c.email }, { tag: getProvider(row.provider)?.name, checkLimit, bulk, ...sourceOf(row) })
  } catch (e) {
    console.warn('[integrations] contact upsert failed:', (e as Error).message)
    return null
  }
}

const STEP: Record<OrderStage, number> = { unknown: 0, pending: 0, confirmed: 1, processing: 2, shipped: 3, delivered: 4, cancelled: 5, refunded: 5 }

/**
 * An order only goes forward, except when it is cancelled or refunded: what WABEK
 * knows from the customer (confirmed) or the carrier (delivered) is not undone by
 * a store that has not caught up. A cancelled order that is worked on again goes on.
 */
export function nextStage(known: OrderStage | null | undefined, news: OrderStage): OrderStage {
  if (known && news === 'unknown') return known
  if (!known || news === 'cancelled' || news === 'refunded') return news
  if (STEP[known] === 5) return STEP[news] >= 1 ? news : known
  return STEP[news] >= STEP[known] ? news : known
}

interface ProcessOptions {
  /** Messages to the customer. */
  notify: boolean
  /** Invoices and carrier tracking. Default: the same as `notify`. */
  follow?: boolean
  bulk?: boolean
  /** The store says it is a new order (for one without a date). */
  created?: boolean
  checkLimit?: () => Promise<boolean>
}

/** Store an order and do what its new stage calls for: messages, invoice, carrier tracking. */
export async function processOrder(db: Db, row: ConnectionRow, o: NormalizedOrder, opts: ProcessOptions) {
  const { data: prev, error } = await db.from('integration_records').select('id, stage, data').eq('connection_id', row.id).eq('kind', 'order').eq('external_id', o.externalId).maybeSingle()
  if (error) throw error
  const before = (prev?.data || {}) as Partial<NormalizedOrder> & { codDecision?: string; codDecidedAt?: string }
  const stage = nextStage(prev?.stage as OrderStage | null, o.stage)
  const order = {
    ...o, stage,
    // A shipment made in WABEK is not always known to the store.
    ...(!o.trackingNumber && before.trackingNumber ? { trackingNumber: before.trackingNumber, trackingUrl: before.trackingUrl, carrier: before.carrier } : {}),
    ...(before.codDecision ? { codDecision: before.codDecision, codDecidedAt: before.codDecidedAt } : {}),
  }
  const checkLimit = opts.checkLimit || contactLimitChecker(row.user_id)
  const contactId = await contactFor(db, row, o.customer, checkLimit, opts.bulk)
  const rec = await upsertRecord(db, row, 'order', o.externalId, order, { stage, phone: o.customer.phone, contactId })
  if (o.customer.phone) {
    await db.from('integration_records').update({ stage: 'converted' })
      .eq('connection_id', row.id).eq('kind', 'cart').eq('phone', o.customer.phone).eq('stage', 'open')
  }
  if (prev && COD_SOURCES.includes(row.provider)) await codOrderChangedInStore(db, row, o)
  // Trendyol forbids contacting buyers off-platform (and hides their phone); Foodics
  // orders are point-of-sale tickets — neither gets customer messages.
  const follow = opts.follow ?? opts.notify
  if (!follow || row.provider === 'trendyol' || row.provider === 'foodics') return rec

  // "New" = first time we see it AND created recently. An old order that WABEK
  // meets for the first time (somebody edited a note) is stored and nothing else:
  // its customer got the parcel long ago, and its invoice exists.
  const created = o.createdAt ? Date.parse(o.createdAt) : NaN
  const isNew = !prev && (Number.isFinite(created) ? Date.now() - created < 48 * 3600_000 : opts.created === true)
  if (!prev && !isNew) return rec
  const lang = await accountLang(db, row)
  const vars = orderVars(row, order, lang)
  const tell = (key: NotifyKey) => (opts.notify ? notify(db, row, key, o.customer.phone, vars, o.externalId, o.externalId) : null)
  if (isNew && (stage === 'pending' || stage === 'confirmed' || stage === 'processing' || stage === 'unknown')) {
    // Unpaid COD orders go to the COD confirmation bot (lib/crm-qw/cod.ts); when it
    // takes the order (confirmation sent, or flagged for review) we stay quiet.
    const handled = o.isCod && !o.paid && row.settings?.cod_handoff !== false ? await handOffCod(db, row, o) : false
    if (!handled) await tell('order_created')
  }
  if (prev?.stage !== stage) {
    if (stage === 'shipped') await tell('order_shipped')
    if (stage === 'delivered') await tell('order_delivered')
    if (stage === 'cancelled' && prev) await tell('order_cancelled')
    if (order.trackingNumber && stage === 'shipped') await registerShipmentFromOrder(db, row, rec.id, order)
  }
  if (prev?.stage !== stage || (o.paid && !before.paid)) await afterOrderStage(db, row, rec.id, order)
  return rec
}

/** A store order that shipped with a known carrier → tracked shipment (when that carrier is connected). */
async function registerShipmentFromOrder(db: Db, row: ConnectionRow, recordId: string, o: NormalizedOrder) {
  const carrier = String(o.carrier || '').toLowerCase()
  const match = (['aramex', 'smsa', 'bosta', 'yurtici', 'mng'] as const).find(id => carrier.replace(/[^a-z]/g, '').includes(id === 'yurtici' ? 'yurt' : id))
  if (!match || !o.trackingNumber) return
  const { data: carrierConn } = await db.from('integration_connections').select('id').eq('user_id', row.user_id).eq('provider', match).in('status', ACTIVE).limit(1).maybeSingle()
  if (!carrierConn) return
  await db.from('integration_shipments').upsert({
    user_id: row.user_id, connection_id: carrierConn.id, order_record_id: recordId, order_reference: o.number,
    tracking_number: o.trackingNumber, tracking_url: o.trackingUrl || SHIPPING_CONNECTORS[match]?.trackingUrl(o.trackingNumber),
    recipient_phone: o.customer.phone || null, recipient_name: o.customer.name || null,
    // The store already sent "shipped" — carrier updates continue from here.
    last_notified_stage: 'created',
  }, { onConflict: 'connection_id,tracking_number', ignoreDuplicates: true })
}

/** Accounting: auto-invoice orders when they reach the configured stage (Business plan). */
export async function afterOrderStage(db: Db, store: Pick<ConnectionRow, 'user_id'>, recordId: string, o: NormalizedOrder) {
  // Also while the program refuses the keys: the invoice is then tried again (retryInvoices).
  const { data: accts } = await db.from('integration_connections').select('*').eq('user_id', store.user_id).eq('category', 'accounting').in('status', ACTIVE)
  for (const acct of (accts || []) as ConnectionRow[]) {
    if (!invoiceIsDue(acct, o)) continue
    const gate = await integrationGate(store.user_id, db)
    if (!gate.features.allow_accounting_connectors) return
    // A failure is in the activity of the connection.
    try { await createInvoiceForOrder(db, acct, recordId, o, { eInvoice: gate.features.allow_einvoicing && acct.settings?.einvoice === true, retry: true }) } catch { /* logged */ }
  }
}

function invoiceIsDue(acct: ConnectionRow, o: NormalizedOrder): boolean {
  if (o.stage === 'cancelled' || o.stage === 'refunded') return false
  const when = acct.settings?.auto_invoice_on as string | undefined
  if (when === 'delivered') return o.stage === 'delivered'
  // An order that is being packed or on its way was confirmed, also when the store has no step for it.
  return when === 'confirmed' && (o.paid || STEP[o.stage] >= STEP.confirmed)
}

// ── Inbound events (webhooks) ───────────────────────────────────────────────
export async function handleInbound(db: Db, row: ConnectionRow, events: InboundEvent[]): Promise<{ handled: number }> {
  let handled = 0
  const checkLimit = contactLimitChecker(row.user_id)
  for (const ev of events) {
    try {
      switch (ev.kind) {
        case 'order.created':
        case 'order.updated':
          await processOrder(db, row, ev.order, { notify: true, checkLimit, created: ev.kind === 'order.created' })
          await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'in', event: ev.kind, externalId: ev.order.externalId, detail: ev.order.stage })
          break
        case 'order.stage': {
          const { data: rec } = await db.from('integration_records').select('data').eq('connection_id', row.id).eq('kind', 'order').eq('external_id', ev.orderId).maybeSingle()
          if (!rec) continue
          const known = rec.data as NormalizedOrder
          await processOrder(db, row, {
            ...known, stage: ev.stage, trackingNumber: ev.trackingNumber || known.trackingNumber, trackingUrl: ev.trackingUrl || known.trackingUrl, carrier: ev.carrier || known.carrier,
          }, { notify: true, checkLimit })
          await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'in', event: 'order.updated', externalId: ev.orderId, detail: ev.stage })
          break
        }
        case 'customer.upsert': {
          const contactId = await contactFor(db, row, ev.customer, checkLimit)
          await upsertRecord(db, row, 'customer', ev.customer.externalId, ev.customer, { phone: ev.customer.phone, contactId })
          await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'in', event: ev.kind, externalId: ev.customer.externalId })
          break
        }
        case 'cart.abandoned':
          await storeCart(db, row, ev.cart)
          await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'in', event: ev.kind, externalId: ev.cart.externalId })
          break
        case 'shipment.update':
          await applyTracking(db, row, ev.tracking)
          break
        case 'app.authorized': {
          await db.from('integration_connections').update({
            credentials: encryptCredentials(row.id, { ...ev.credentials }), status: 'connected', last_error: null, updated_at: new Date().toISOString(),
          }).eq('id', row.id)
          break
        }
        case 'app.uninstalled':
          await db.from('integration_connections').update({ status: 'disconnected', updated_at: new Date().toISOString() }).eq('id', row.id)
          await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'in', event: 'app.uninstalled' })
          break
        default:
          continue
      }
      handled++
    } catch (e) {
      await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'in', event: ev.kind, status: 'error', detail: errorText(e) })
    }
  }
  await db.from('integration_connections').update({ last_webhook_at: new Date().toISOString() }).eq('id', row.id)
  return { handled }
}

async function storeCart(db: Db, row: ConnectionRow, cart: NormalizedCart) {
  const { data: prev } = await db.from('integration_records').select('stage').eq('connection_id', row.id).eq('kind', 'cart').eq('external_id', cart.externalId).maybeSingle()
  const keep = prev?.stage && prev.stage !== 'open' ? prev.stage : 'open'
  await upsertRecord(db, row, 'cart', cart.externalId, cart, { stage: keep, phone: cart.customer.phone })
}

/** A cart that could not be asked about waits this long; then it is too late for a reminder. */
const CART_MAX_AGE = 3 * 24 * 3600_000

/** Carts left `cart_delay_minutes` (default 60) without an order → one reminder. */
export async function processDueCarts(db: Db, budgetMs = 8000): Promise<number> {
  const started = Date.now()
  // Each store's own delay decides what is due, and every store gets its turn (migration 504).
  const { data: carts, error } = await db.rpc('integration_carts_due', { p_limit: 50 })
  if (error) throw error
  let sent = 0
  const conns = new Map<string, ConnectionRow | null>()
  const close = (id: string, stage: string) => db.from('integration_records').update({ stage }).eq('id', id).eq('stage', 'open')
  /** Something else is in the way: the cart stays open and comes up again after the store's delay. */
  const later = async (id: string) => {
    const { data } = await db.from('integration_records').select('created_at').eq('id', id).maybeSingle()
    if (data && Date.now() - Date.parse(data.created_at) > CART_MAX_AGE) await close(id, 'expired')
    else await db.from('integration_records').update({ synced_at: new Date().toISOString() }).eq('id', id)
  }
  for (const c of (carts || []) as { id: string; connection_id: string; external_id: string; data: NormalizedCart; phone: string | null }[]) {
    if (Date.now() - started > budgetMs) break
    if (!conns.has(c.connection_id)) {
      const { data, error: failed } = await db.from('integration_connections').select('*').eq('id', c.connection_id).maybeSingle()
      if (failed) continue
      conns.set(c.connection_id, (data as ConnectionRow) || null)
    }
    const row = conns.get(c.connection_id)
    if (!row || !ACTIVE.includes(row.status)) { await close(c.id, 'expired'); continue }
    const allowed = await planSays(db, row)
    if (allowed !== true) { await (allowed === null ? later(c.id) : close(c.id, 'expired')); continue }
    const cart = c.data
    const lang = await accountLang(db, row)
    const result = cart.checkoutUrl ? await notify(db, row, 'abandoned_cart', c.phone || '', {
      customer_name: (cart.customer?.firstName || cart.customer?.name || '').split(' ')[0],
      total: cart.total?.amount ? formatMoney(cart.total.amount, cart.total.currency, lang) : '',
      store_name: row.display_name || getProvider(row.provider)?.name || '',
      checkout_url: cart.checkoutUrl,
    }, c.external_id, c.external_id) : 'no'
    if (result === 'later') await later(c.id)
    else await close(c.id, result === 'sent' ? 'notified' : 'skipped')
    if (result === 'sent') sent++
  }
  return sent
}

// ── COD: hand-off to the confirmation bot (crm/quick-wins) ─────────────────
const COD_SOURCES = ['salla', 'zid', 'shopify', 'ikas']

/**
 * Gives a new unpaid COD order to lib/crm-qw/cod.ts createOrder. Returns true
 * when the bot took it (confirmation sent or order flagged), false when the
 * bot is off, not in the plan, or not available — the caller then sends the
 * plain "Order received" message.
 */
async function handOffCod(db: Db, row: ConnectionRow, o: NormalizedOrder): Promise<boolean> {
  if (!COD_SOURCES.includes(row.provider) || !o.customer.phone) return false
  try {
    const cod = await import('../crm-qw/cod')
    const addr = o.shippingAddress
    const r = await cod.createOrder(row.user_id, {
      source: row.provider as 'salla' | 'zid' | 'shopify' | 'ikas', external_id: o.externalId, order_number: o.number,
      customer_name: o.customer.name || null, phone: o.customer.phone, currency: o.total.currency || null, total: o.total.amount,
      items: (o.items || []).slice(0, 50).map(i => ({ name: i.name, quantity: i.quantity, price: i.unitPrice })),
      shipping_address: addr ? [addr.line1, addr.line2, addr.district, addr.city, addr.country].filter(Boolean).join(', ') : null,
      payment_method: 'cod', instance_id: row.settings?.instance_id || null,
    }, { type: 'store', id: row.id })
    if (!r.ok) {
      await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'out', event: 'cod.handoff', status: 'skipped', externalId: o.externalId, detail: r.code })
      return false
    }
    const status = String(r.order?.status || '')
    const taken = status === 'pending' || status === 'flagged' || !!r.order?.sent_at || !r.created
    await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'out', event: 'cod.handoff', status: taken ? 'ok' : 'skipped', externalId: o.externalId, detail: status })
    return taken
  } catch (e) {
    await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'out', event: 'cod.handoff', status: 'error', externalId: o.externalId, detail: errorText(e) })
    return false
  }
}

/** Order record + its store connection (used by the shipment flow). */
export async function codOrder(db: Db, recordId: string) {
  const { data: rec } = await db.from('integration_records').select('id, connection_id, external_id, data, stage, user_id').eq('id', recordId).eq('kind', 'order').maybeSingle()
  if (!rec) return null
  const { data: row } = await db.from('integration_connections').select('*').eq('id', rec.connection_id).maybeSingle()
  return row ? { rec, row: row as ConnectionRow } : null
}

// ── Initial import / polling ────────────────────────────────────────────────
type Phase = 'customers' | 'orders' | 'products' | 'contacts' | 'done'
/** Where a long read stopped: the provider's page and how many of its records are done. */
interface Place { cursor: string | null; skip: number }

/** This one record is the problem; the ones after it can go on. Anything else (keys, network, limits, our database) stops the run. */
function onlyThisRecord(e: unknown): boolean {
  if (e instanceof ConnectorError) return ['provider_error', 'not_found', 'invalid_input'].includes(e.code) && (e.status ?? 400) < 500
  return /^2[23]/.test(String((e as { code?: string })?.code || '')) // Postgres: a value it cannot store
}

/**
 * Reads a provider's list page by page and handles the records in small groups
 * until the list or the time ends. The place is saved after every page and when
 * time runs out, so the next run goes on from there. Returns null at the end of the list.
 */
async function readPages<T extends { externalId: string }>(db: Db, row: ConnectionRow, p: {
  what: string
  from: Place | null
  until: number
  load: (cursor: string | null) => Promise<Page<T>>
  each: (item: T) => Promise<unknown>
  save: (at: Place) => Promise<void>
  /** Records handled at the same time. */
  group?: number
  onDone?: (n: number) => void
}): Promise<Place | null> {
  const size = p.group || 5
  let at: Place = p.from || { cursor: null, skip: 0 }
  for (let first = true; first || Date.now() < p.until; first = false) {
    let page: Page<T>
    try { page = await p.load(at.cursor) } catch (e) {
      // The provider no longer knows this page (page tokens expire): the next run starts the list again.
      if (at.cursor && onlyThisRecord(e)) await p.save({ cursor: null, skip: 0 })
      throw e
    }
    for (let i = at.skip; i < page.items.length; i += size) {
      const items = page.items.slice(i, i + size)
      const results = await Promise.allSettled(items.map(p.each))
      for (let n = 0; n < results.length; n++) {
        const r = results[n]
        if (r.status === 'fulfilled') continue
        if (!onlyThisRecord(r.reason)) { await p.save({ cursor: at.cursor, skip: i }); throw r.reason }
        await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'sync', event: p.what, status: 'error', externalId: items[n].externalId, detail: errorText(r.reason) })
      }
      p.onDone?.(items.length)
      if (Date.now() >= p.until && i + size < page.items.length) {
        at = { cursor: at.cursor, skip: i + size }
        await p.save(at)
        return at
      }
    }
    if (!page.next) return null
    at = { cursor: page.next, skip: 0 }
    await p.save(at)
  }
  return at
}

interface ImportState extends Partial<Place> { phase: Phase | null; started?: string; refused?: Phase[] }

/**
 * One bounded step of the initial import (the dashboard calls it in a loop
 * until `done`). Imported orders never send WhatsApp messages.
 */
export async function runImportStep(db: Db, row: ConnectionRow, budgetMs = 8000): Promise<{ phase: Phase; imported: number; done: boolean; refused: Phase[] }> {
  const until = Date.now() + budgetMs
  const ctx = await contextFor(row, db)
  const cur = (row.sync_cursor?.import || { phase: null }) as ImportState
  const phases: Phase[] = row.category === 'store' ? ['customers', 'orders', 'products']
    : row.category === 'crm' || row.category === 'accounting' ? ['contacts', ...(row.provider === 'foodics' ? ['orders' as Phase] : [])]
    : []
  const resumed = !!cur.phase && phases.includes(cur.phase)
  let phase: Phase = resumed ? cur.phase! : (phases[0] || 'done')
  let at: Place | null = resumed ? { cursor: cur.cursor || null, skip: cur.skip || 0 } : null
  const started = (resumed && cur.started) || new Date().toISOString()
  const refused: Phase[] = (resumed && cur.refused) || []
  let imported = 0
  const checkLimit = contactLimitChecker(row.user_id)
  const save = (p: Place | null) => saveCursor(db, row, { import: { phase, cursor: p?.cursor ?? null, skip: p?.skip || 0, started, ...(refused.length ? { refused } : {}) } })
  const read = <T extends { externalId: string }>(load: (cursor: string | null) => Promise<Page<T>>, each: (item: T) => Promise<unknown>) =>
    readPages<T>(db, row, { what: `import.${phase}`, from: at, until, load, each, save, onDone: n => { imported += n } })
  const person = (kind: 'customer' | 'contact') => async (c: NormalizedCustomer) => {
    const contactId = await contactFor(db, row, c, checkLimit, true)
    await upsertRecord(db, row, kind, c.externalId, c, { phone: c.phone, contactId })
  }
  const order = (o: NormalizedOrder) => processOrder(db, row, o, { notify: false, checkLimit, bulk: true })
  const store = STORE_CONNECTORS[row.provider]
  const books = ACCOUNTING_CONNECTORS[row.provider]
  const crm = CRM_CONNECTORS[row.provider]
  try {
    while (phase !== 'done' && Date.now() < until) {
      try {
        if (phase === 'customers') at = await read(c => store!.listCustomers(ctx, c), person('customer'))
        else if (phase === 'orders') at = await read(c => (store ? store.listOrders(ctx, c, null) : books!.listOrders!(ctx, c, null)), order)
        else if (phase === 'products') at = store?.listProducts ? await read(c => store.listProducts!(ctx, c), p => upsertRecord(db, row, 'product', p.externalId, p, {})) : null
        else if (crm) at = await read(c => crm.listContacts(ctx, c, null), person('contact'))
        else at = books?.listCustomers ? await read(c => books.listCustomers!(ctx, c), person('customer')) : null
      } catch (e) {
        // The keys may not read this list: say so and go on with the next one.
        if (errorCode(e) !== 'forbidden') throw e
        await markError(db, row, e)
        await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'sync', event: `import.${phase}`, status: 'error', detail: errorText(e) })
        refused.push(phase)
        at = null
      }
      if (!at) {
        phase = phases[phases.indexOf(phase) + 1] || 'done'
        await save(null)
      }
    }
  } catch (e) {
    await markError(db, row, e)
    throw e
  }
  const done = phase === 'done'
  if (done) {
    await saveCursor(db, row, {
      import_done_at: new Date().toISOString(),
      // The regular sync goes on from the moment the import began.
      ...(row.category === 'crm' ? { pull_since: started, pull: null } : row.sync_cursor?.poll_since ? {} : { poll_since: started }),
    })
    if (!refused.length) await markWorking(db, row)
  }
  await db.from('integration_connections').update({ last_sync_at: new Date().toISOString() }).eq('id', row.id)
  if (imported) await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'sync', event: `import.${done ? 'done' : 'step'}`, detail: String(imported) })
  return { phase, imported, done, refused }
}

async function saveCursor(db: Db, row: ConnectionRow, patch: Record<string, unknown>) {
  row.sync_cursor = { ...(row.sync_cursor || {}), ...patch }
  const { error } = await db.from('integration_connections').update({ sync_cursor: row.sync_cursor }).eq('id', row.id)
  if (error) throw error
}

/**
 * Reads what changed since the last complete read. `<name>_since` moves only
 * when the whole list was read; `<name>` holds the place in between.
 */
async function readChanges<T extends { externalId: string }>(db: Db, row: ConnectionRow, name: 'poll' | 'pull', since: string | null, until: number,
  load: (cursor: string | null, since: string | null) => Promise<Page<T>>, each: (item: T) => Promise<unknown>, group?: number): Promise<number> {
  const open = row.sync_cursor?.[name] as (Place & { since: string | null; started: string }) | null | undefined
  const from = open?.since ?? since
  const started = open?.started || new Date().toISOString()
  let n = 0
  const end = await readPages<T>(db, row, {
    what: `${name}.record`, from: open || null, until, load: c => load(c, from), each, group, onDone: k => { n += k },
    save: at => saveCursor(db, row, { [name]: { ...at, since: from, started } }),
  })
  if (!end) await saveCursor(db, row, { [name]: null, [`${name}_since`]: started })
  return n
}

/** Stores without webhooks (Trendyol) and Foodics: fetch orders changed since the last poll. */
export async function pollOrders(db: Db, row: ConnectionRow, budgetMs = 8000): Promise<number> {
  const since = row.sync_cursor?.poll_since || new Date(Date.now() - 24 * 3600_000).toISOString()
  const ctx = await contextFor(row, db)
  const source = row.category === 'store' ? STORE_CONNECTORS[row.provider] : ACCOUNTING_CONNECTORS[row.provider]
  if (!source?.listOrders) return 0
  const checkLimit = contactLimitChecker(row.user_id)
  const n = await readChanges<NormalizedOrder>(db, row, 'poll', since, Date.now() + budgetMs,
    (cursor, from) => source.listOrders!(ctx, cursor, from), o => processOrder(db, row, o, { notify: true, checkLimit }), 1)
  await db.from('integration_connections').update({ last_sync_at: new Date().toISOString() }).eq('id', row.id)
  return n
}

// ── Shipping ────────────────────────────────────────────────────────────────
export async function createShipment(db: Db, row: ConnectionRow, req: ShipmentRequest, opts: { orderRecordId?: string | null; notify?: boolean }) {
  const conn = SHIPPING_CONNECTORS[row.provider]
  if (!conn?.createShipment) throw new ConnectorError('not_supported', 'This carrier does not support creating shipments through its API')
  const ctx = await contextFor(row, db)
  const r = await conn.createShipment(ctx, req)
  const { data, error } = await db.from('integration_shipments').insert({
    user_id: row.user_id, connection_id: row.id, order_record_id: opts.orderRecordId || null, order_reference: req.reference,
    tracking_number: r.trackingNumber, tracking_url: r.trackingUrl, label_url: r.labelUrl || null,
    recipient_phone: req.receiver.phone || null, recipient_name: req.receiver.name || null, notify_whatsapp: opts.notify !== false,
  }).select('*').single()
  if (error) throw error
  await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'out', event: 'shipment.create', externalId: r.trackingNumber, detail: req.reference })
  if (opts.orderRecordId) await moveOrder(db, opts.orderRecordId, 'shipped', { notify: opts.notify !== false, trackingNumber: r.trackingNumber, trackingUrl: r.trackingUrl, carrier: getProvider(row.provider)?.name || row.provider })
  return data
}

/**
 * A carrier moved the parcel of a store order: the order record follows, the store
 * is told, and what belongs to the stage happens as if the store had said it.
 */
async function moveOrder(db: Db, orderRecordId: string, stage: 'shipped' | 'delivered', p: { notify: boolean; trackingNumber: string; trackingUrl: string; carrier: string }) {
  const found = await codOrder(db, orderRecordId)
  if (!found || nextStage(found.rec.stage as OrderStage, stage) !== stage) return
  const { rec, row } = found
  const parcel = { trackingNumber: p.trackingNumber, trackingUrl: p.trackingUrl, carrier: p.carrier }
  // First the record: the store answers with a webhook of its own, which then is no news.
  await processOrder(db, row, { ...(rec.data as NormalizedOrder), stage, ...parcel }, { notify: p.notify, follow: true })
  if (row.status === 'disconnected') return
  try { await STORE_CONNECTORS[row.provider]?.pushOrderStatus?.(await contextFor(row, db), rec.external_id, stage, parcel) }
  catch (e) { await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'out', event: 'order.status', status: 'error', externalId: rec.external_id, detail: errorText(e) }) }
}

const OVER = ['delivered', 'returned', 'cancelled']

/** Apply a tracking result to a stored shipment and send the WhatsApp update when the stage changed. */
export async function applyTracking(db: Db, carrierRow: ConnectionRow, t: TrackingResult) {
  const { data: s, error } = await db.from('integration_shipments').select('*').eq('connection_id', carrierRow.id).eq('tracking_number', t.trackingNumber).maybeSingle()
  if (error) throw error
  if (!s) return
  // Carriers also send older steps late: a parcel that arrived is not on its way again.
  const stage = t.stage === 'unknown' || (OVER.includes(s.stage) && !OVER.includes(t.stage)) ? s.stage : t.stage
  const changed = s.stage !== stage
  await db.from('integration_shipments').update({
    stage, ...(stage === t.stage && t.description ? { status_text: t.description.slice(0, 300) } : {}),
    ...(t.events?.length ? { events: t.events.slice(0, 50) } : {}), last_checked_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    ...(stage === 'delivered' && !s.delivered_at ? { delivered_at: t.deliveredAt && Number.isFinite(Date.parse(t.deliveredAt)) ? t.deliveredAt : new Date().toISOString() } : {}),
  }).eq('id', s.id)
  if (!changed) return
  let told = false
  if (s.notify_whatsapp && NOTIFY_SHIPMENT_STAGES.includes(stage) && s.last_notified_stage !== stage) {
    const lang = await accountLang(db, carrierRow)
    told = (await notify(db, carrierRow, 'shipment_update', s.recipient_phone || '', {
      customer_name: String(s.recipient_name || '').split(' ')[0],
      order_number: s.order_reference || '', status: SHIPMENT_STATUS_TEXT[stage]?.[lang] || stage,
      carrier: getProvider(carrierRow.provider)?.name || '', tracking_number: s.tracking_number, tracking_url: s.tracking_url || '',
    }, `${s.tracking_number}:${stage}`, s.tracking_number)) === 'sent'
    if (told) await db.from('integration_shipments').update({ last_notified_stage: stage }).eq('id', s.id)
  }
  // One message about the delivery is enough: the carrier's, else the store's.
  if (stage === 'delivered' && s.order_record_id) {
    await moveOrder(db, s.order_record_id, 'delivered', { notify: s.notify_whatsapp && !told, trackingNumber: s.tracking_number, trackingUrl: s.tracking_url || '', carrier: getProvider(carrierRow.provider)?.name || '' })
  }
}

/** Poll carriers for open shipments: the ones not looked at for longest of every connection, connections sharing the time. */
export async function pollShipments(db: Db, budgetMs = 8000): Promise<number> {
  const until = Date.now() + budgetMs
  const { data: rows, error } = await db.rpc('integration_shipments_due', { p_each: 25, p_limit: 500 })
  if (error) throw error
  const byConn = new Map<string, string[]>()
  for (const r of (rows || []) as { connection_id: string; tracking_number: string }[]) byConn.set(r.connection_id, [...(byConn.get(r.connection_id) || []), r.tracking_number])
  const queue = Array.from(byConn.entries())
  const checked = (connId: string, numbers: string[]) =>
    db.from('integration_shipments').update({ last_checked_at: new Date().toISOString() }).eq('connection_id', connId).in('tracking_number', numbers)
  let n = 0
  for (let i = 0; i < queue.length; i++) {
    if (Date.now() >= until) break
    const [connId, numbers] = queue[i]
    const { data: row, error: failed } = await db.from('integration_connections').select('*').eq('id', connId).maybeSingle()
    if (failed) continue
    const conn = row ? SHIPPING_CONNECTORS[(row as ConnectionRow).provider] : undefined
    if (!row || !conn || row.status === 'disconnected' || !(await planAllows(db, row as ConnectionRow))) { await checked(connId, numbers); continue }
    try {
      const share = Date.now() + timeShare(until - Date.now(), queue.length - i, 1000)
      const results = await conn.track(await contextFor(row as ConnectionRow, db), numbers, share)
      if (row.last_error) await markWorking(db, row as ConnectionRow)
      for (const t of results) {
        try { await applyTracking(db, row as ConnectionRow, t); n++ }
        catch (e) { await logEvent(db, { userId: row.user_id, connectionId: connId, direction: 'in', event: 'shipment.update', status: 'error', externalId: t.trackingNumber, detail: errorText(e) }) }
      }
      // Asked about but not in the answer; numbers there was no time for come first next time.
      const seen = new Set(results.map(r => r.trackingNumber))
      if (Date.now() < share) { const missing = numbers.filter(x => !seen.has(x)); if (missing.length) await checked(connId, missing) }
    } catch (e) {
      await markError(db, row as ConnectionRow, e)
      await checked(connId, numbers)
    }
  }
  return n
}

// ── Accounting ──────────────────────────────────────────────────────────────
const INVOICE_WORDS: Record<MsgLang, { shipping: string; other: string; item: string; note: string }> = {
  en: { shipping: 'Shipping', other: 'Other charges', item: 'Order', note: 'Order' },
  ar: { shipping: 'الشحن', other: 'رسوم أخرى', item: 'طلب', note: 'طلب' },
  fr: { shipping: 'Livraison', other: 'Autres frais', item: 'Commande', note: 'Commande' },
  tr: { shipping: 'Kargo', other: 'Diğer ücretler', item: 'Sipariş', note: 'Sipariş' },
}

export function invoiceFromOrder(o: NormalizedOrder, eInvoice: boolean, lang: MsgLang = 'en'): InvoiceRequest {
  const words = INVOICE_WORDS[lang]
  return {
    reference: o.number || o.externalId, customer: o.customer, currency: o.total.currency || 'SAR',
    issueDate: isoDate(), lines: orderInvoiceLines(o, words), taxIncluded: true, taxRate: orderTaxRate(o),
    notes: `${words.note} ${o.number}`, eInvoice,
  }
}

/** Passing trouble (keys, network, limits, the program's own errors): the invoice is tried again. */
const passes = (e: unknown) => !(e instanceof ConnectorError) || ['auth_failed', 'forbidden', 'rate_limited', 'provider_timeout', 'provider_unreachable'].includes(e.code) || (e.status ?? 0) >= 500

/**
 * One invoice per order and program, also when two events arrive at once or the
 * button is pressed twice. null = there is one already, or it is being made now.
 */
export async function createInvoiceForOrder(db: Db, acct: ConnectionRow, orderRecordId: string, o: NormalizedOrder, opts: {
  eInvoice: boolean
  /** Automatic: try again later when the trouble passes. */
  retry?: boolean
  /** The failed line in the activity this is another try of. */
  again?: { id: string; first: number }
  /** Asked for by hand: a run that was cut off long ago does not count as an invoice. */
  takeOver?: boolean
}): Promise<InvoiceResult | null> {
  const conn = ACCOUNTING_CONNECTORS[acct.provider]
  if (!conn?.createInvoice) throw new ConnectorError('not_supported', 'This provider does not create invoices')
  const { data: existing, error } = await db.from('integration_records').select('id').eq('connection_id', acct.id).eq('kind', 'invoice').eq('local_ref', orderRecordId).limit(1).maybeSingle()
  if (error) throw error
  if (existing) return null
  const claim = `${acct.id}:invoice:${orderRecordId}`
  const log = { userId: acct.user_id, connectionId: acct.id, direction: 'out' as const }
  if (opts.again) {
    const { data: mine, error: taken } = await db.from('integration_events').update({ dedupe_key: claim, status: 'skipped', detail: o.number, retry_at: null })
      .eq('id', opts.again.id).not('retry_at', 'is', null).select('id')
    if (taken?.code === '23505') { await db.from('integration_events').update({ retry_at: null }).eq('id', opts.again.id); return null }
    if (taken) throw taken
    if (!mine?.length) return null
  } else {
    if (opts.takeOver) {
      await db.from('integration_events').update({ dedupe_key: null, status: 'error', detail: 'provider_timeout' })
        .eq('dedupe_key', claim).eq('status', 'skipped').lt('created_at', new Date(Date.now() - 15 * 60_000).toISOString())
    }
    if (!(await logEvent(db, { ...log, event: 'invoice.create', status: 'skipped', externalId: o.externalId, detail: o.number, dedupeKey: claim }))) return null
  }
  let inv: InvoiceResult
  try {
    inv = await conn.createInvoice(await contextFor(acct, db), { ...invoiceFromOrder(o, opts.eInvoice, await accountLang(db, acct)), customerId: await knownCustomer(db, acct, o.customer) })
  } catch (e) {
    // After 1, 2, 4 … hours, for about three days.
    const age = opts.again ? Date.now() - opts.again.first : 0
    const wait = Math.max(3600_000, age)
    await failClaim(db, claim, errorText(e), opts.retry && passes(e) && age < 3 * 24 * 3600_000 ? { at: new Date(Date.now() + wait).toISOString(), recordId: orderRecordId } : undefined)
    if (errorCode(e) === 'auth_failed') await markError(db, acct, e)
    throw e
  }
  // The claim stays when this fails: the invoice exists, and a second one must not be made.
  await finishClaim(db, claim, { externalId: inv.externalId, detail: [inv.number, o.number].filter(Boolean).join(' · ') })
  const wrong = totalDiffers(inv.total, o.total.amount)
  await upsertRecord(db, acct, 'invoice', inv.externalId, {
    ...inv, reference: o.number, total: o.total, ...(wrong ? { invoiceTotal: inv.total } : {}), customer: o.customer, source: 'order',
  }, { stage: inv.status, phone: o.customer.phone, localRef: orderRecordId })
  if (wrong) await logEvent(db, { ...log, event: 'invoice.total', status: 'error', externalId: inv.externalId, detail: `${inv.total} ≠ ${o.total.amount} ${o.total.currency}` })
  return inv
}

/** Automatic invoices that failed for a passing reason. */
export async function retryInvoices(db: Db, budgetMs = 3000): Promise<number> {
  const until = Date.now() + budgetMs
  const { data: rows, error } = await db.from('integration_events').select('id, connection_id, record_id, created_at').lte('retry_at', new Date().toISOString())
    .order('retry_at', { ascending: true }).limit(20)
  if (error) throw error
  let made = 0
  for (const r of rows || []) {
    if (Date.now() >= until) break
    const [{ data: acct }, { data: rec }] = await Promise.all([
      db.from('integration_connections').select('*').eq('id', r.connection_id).maybeSingle(),
      db.from('integration_records').select('id, data, stage').eq('id', r.record_id).maybeSingle(),
    ])
    const o = rec && { ...(rec.data as NormalizedOrder), stage: rec.stage as OrderStage }
    // No longer wanted: the store or the program was removed, the order cancelled, automatic invoices switched off.
    if (!acct || !o || !ACTIVE.includes(acct.status) || !(await planAllows(db, acct as ConnectionRow)) || !invoiceIsDue(acct as ConnectionRow, o)) {
      await db.from('integration_events').update({ retry_at: null }).eq('id', r.id)
      continue
    }
    try {
      const gate = await integrationGate(acct.user_id, db)
      if (await createInvoiceForOrder(db, acct as ConnectionRow, rec.id, o, {
        eInvoice: gate.features.allow_einvoicing && acct.settings?.einvoice === true, retry: true, again: { id: r.id, first: Date.parse(r.created_at) },
      })) made++
    } catch { /* logged, and the new line has its own time */ }
  }
  return made
}

/** The program's own id of this person: from their last invoice there, or from the customers read from it. */
async function knownCustomer(db: Db, acct: ConnectionRow, c: NormalizedCustomer): Promise<string | undefined> {
  if (!c.phone && !c.email) return undefined
  const q = db.from('integration_records').select('kind, external_id, data').eq('connection_id', acct.id)
  const { data } = await (c.phone ? q.in('kind', ['invoice', 'customer']).eq('phone', c.phone) : q.eq('kind', 'invoice').eq('data->customer->>email', c.email!))
    .order('synced_at', { ascending: false }).limit(20)
  return (data || []).map(r => (r.kind === 'customer' ? r.external_id as string : (r.data as InvoiceResult | null)?.customerId)).find(Boolean)
}

export async function createInvoiceForDeal(db: Db, acct: ConnectionRow, deal: NormalizedDeal, opts: { eInvoice: boolean }): Promise<InvoiceResult> {
  const conn = ACCOUNTING_CONNECTORS[acct.provider]
  if (!conn?.createInvoice) throw new ConnectorError('not_supported', 'This provider does not create invoices')
  const amount = deal.amount?.amount || 0
  const customer = deal.contact
  // An invoice needs somebody to pay it: the deal's title is not a customer.
  if (!customer || !(customer.name || customer.phone || customer.email)) throw new ConnectorError('invalid_input', 'deal_no_contact')
  const inv = await conn.createInvoice(await contextFor(acct, db), {
    reference: deal.externalId, customer, customerId: await knownCustomer(db, acct, customer),
    currency: deal.amount?.currency || 'SAR', issueDate: isoDate(), lines: [{ description: deal.title, quantity: 1, unitPrice: amount }],
    notes: deal.title, eInvoice: opts.eInvoice,
  })
  // The value of a deal is without tax: the program adds it, and its total is the one to show.
  const total = inv.total && deal.amount ? { ...deal.amount, amount: inv.total } : deal.amount
  await upsertRecord(db, acct, 'invoice', inv.externalId, { ...inv, reference: deal.title, total, customer: deal.contact, source: 'deal' }, { stage: inv.status, phone: deal.contact?.phone, localRef: `deal:${deal.externalId}` })
  await logEvent(db, { userId: acct.user_id, connectionId: acct.id, direction: 'out', event: 'invoice.create', externalId: inv.externalId, detail: deal.title })
  return inv
}

/** Payment status back: refresh open invoices (oldest first). */
export async function refreshInvoices(db: Db, budgetMs = 6000): Promise<number> {
  const started = Date.now()
  const { data: recs } = await db.from('integration_records').select('id, connection_id, external_id, stage, data, user_id')
    .eq('kind', 'invoice').in('stage', ['draft', 'unpaid', 'partial', 'unknown'])
    .lt('synced_at', new Date(Date.now() - 50 * 60_000).toISOString()).order('synced_at', { ascending: true }).limit(40)
  let n = 0
  for (const r of recs || []) {
    if (Date.now() - started > budgetMs) break
    const { data: acct } = await db.from('integration_connections').select('*').eq('id', r.connection_id).maybeSingle()
    if (!acct || acct.status === 'disconnected' || !(await planAllows(db, acct as ConnectionRow))) {
      await db.from('integration_records').update({ synced_at: new Date().toISOString() }).eq('id', r.id)
      continue
    }
    const conn = ACCOUNTING_CONNECTORS[(acct as ConnectionRow).provider]
    if (!conn?.getInvoice) continue
    try {
      const inv = await conn.getInvoice(await contextFor(acct as ConnectionRow, db), r.external_id)
      await db.from('integration_records').update({ stage: inv.status, data: { ...(r.data as object), status: inv.status, eInvoiceStatus: inv.eInvoiceStatus ?? (r.data as any)?.eInvoiceStatus }, synced_at: new Date().toISOString() }).eq('id', r.id)
      if (acct.last_error) await markWorking(db, acct as ConnectionRow)
      if (inv.status !== r.stage) await logEvent(db, { userId: r.user_id, connectionId: r.connection_id, direction: 'in', event: 'invoice.status', externalId: r.external_id, detail: inv.status })
      n++
    } catch (e) {
      await db.from('integration_records').update({ synced_at: new Date().toISOString() }).eq('id', r.id)
      await markError(db, acct as ConnectionRow, e)
    }
  }
  return n
}

// ── CRM / ERP (#49) ─────────────────────────────────────────────────────────
/** WABEK → CRM: push contacts changed since the last push, oldest change first. */
export async function pushContactsToCrm(db: Db, row: ConnectionRow, limit = 100, budgetMs = 8000): Promise<number> {
  const conn = CRM_CONNECTORS[row.provider]
  if (!conn) return 0
  const until = Date.now() + budgetMs
  const since = String(row.sync_cursor?.push_since || '1970-01-01T00:00:00Z')
  const lastId = String(row.sync_cursor?.push_id || 'ffffffff-ffff-ffff-ffff-ffffffffffff')
  // Contacts changed by one bulk action share their time, so the id is part of the place.
  const { data: contacts, error } = await db.from('contacts').select('id, phone, name, email, tags, updated_at')
    .eq('user_id', row.user_id).or(`updated_at.gt."${since}",and(updated_at.eq."${since}",id.gt.${lastId})`)
    .order('updated_at', { ascending: true }).order('id', { ascending: true }).limit(limit)
  if (error) throw error
  const ctx = await contextFor(row, db)
  let n = 0
  for (const c of contacts || []) {
    if (Date.now() >= until) break
    const phone = isPlaceholderPhone(c.phone) || isHiddenNumber(c.phone) ? '' : String(c.phone || '').replace(/\D/g, '')
    const { data: link } = await db.from('integration_records').select('external_id, synced_at, data')
      .eq('connection_id', row.id).eq('kind', 'contact').eq('contact_id', c.id).limit(1).maybeSingle()
    // Just brought in from the CRM: there is nothing to tell it.
    const known = link && Date.parse(link.synced_at) >= Date.parse(c.updated_at)
    if (!known && (phone || c.email)) {
      try {
        const last = link?.data as { email?: string; pushed?: boolean } | undefined
        const r = await conn.upsertContact(ctx, { externalId: link?.external_id || '', name: c.name || '', phone, email: c.email || undefined, tags: c.tags || [] },
          { newEmail: !!last?.pushed && (last.email || '') !== (c.email || '') })
        await upsertRecord(db, row, 'contact', r.externalId, { externalId: r.externalId, name: c.name, phone, email: c.email, pushed: true }, { phone, contactId: c.id })
        n++
      } catch (e) {
        if (!onlyThisRecord(e)) throw e
        await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'out', event: 'contact.push', status: 'error', externalId: link?.external_id, detail: `${c.name || phone || c.email}: ${errorText(e)}` })
      }
    }
    await saveCursor(db, row, { push_since: c.updated_at, push_id: c.id })
  }
  if (n) await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'out', event: 'contacts.push', detail: String(n) })
  return n
}

/** CRM → WABEK: pull contacts changed since the last pull. */
export async function pullContactsFromCrm(db: Db, row: ConnectionRow, budgetMs = 8000): Promise<number> {
  const conn = CRM_CONNECTORS[row.provider]
  if (!conn) return 0
  const ctx = await contextFor(row, db)
  const checkLimit = contactLimitChecker(row.user_id)
  return readChanges<NormalizedCustomer>(db, row, 'pull', row.sync_cursor?.pull_since || null, Date.now() + budgetMs,
    (cursor, since) => conn.listContacts(ctx, cursor, since), async c => {
      const contactId = await contactFor(db, row, c, checkLimit, true)
      await upsertRecord(db, row, 'contact', c.externalId, c, { phone: c.phone, contactId })
    })
}

/**
 * One round of the two-way CRM sync: contacts out, contacts in, won deals in. A
 * part the CRM refuses does not hold up the others; the first refusal is returned.
 */
export async function syncCrm(db: Db, row: ConnectionRow, budgetMs: number, pushLimit = 100): Promise<{ pushed: number; pulled: number; deals: number; refused?: string }> {
  const until = Date.now() + budgetMs
  const left = () => Math.max(500, until - Date.now())
  const out: { pushed: number; pulled: number; deals: number; refused?: string } = { pushed: 0, pulled: 0, deals: 0 }
  let refusal: unknown
  const part = async (run: () => Promise<number>): Promise<number> => {
    try { return await run() } catch (e) {
      if (errorCode(e) === 'auth_failed') throw e
      refusal = refusal || e
      return 0
    }
  }
  const importing = row.sync_cursor?.import as ImportState | null | undefined
  if (importing?.phase && importing.phase !== 'done') {
    // The first import was left half way (the page was closed): finish it before the regular sync.
    out.pulled = await part(async () => (await runImportStep(db, row, left())).imported)
  } else {
    if (row.settings?.two_way !== false) out.pushed = await part(() => pushContactsToCrm(db, row, pushLimit, left() / 2))
    out.pulled = await part(() => pullContactsFromCrm(db, row, left()))
    out.deals = await part(() => pullWonDeals(db, row))
  }
  if (refusal) { await markError(db, row, refusal); out.refused = errorText(refusal) } else await markWorking(db, row)
  await db.from('integration_connections').update({ last_sync_at: new Date().toISOString() }).eq('id', row.id)
  return out
}

/**
 * Deal adapter: a deal was won in WABEK's CRM (lib/crm/deals.ts, crm/deals)
 * or pulled from Zoho. Creates the sale order / invoice each connected
 * CRM / accounting system is set up for (`settings.deal_won` = 'sale_order' |
 * 'invoice' | 'off'). Returns what was created.
 */
export async function onDealWon(userId: string, deal: NormalizedDeal, db: Db = supabaseAdmin(), opts: { excludeProvider?: string | null } = {}): Promise<Array<{ connectionId: string; provider: string; externalId?: string; error?: string }>> {
  const gate = await integrationGate(userId, db)
  const out: Array<{ connectionId: string; provider: string; externalId?: string; error?: string }> = []
  const { data: rows } = await db.from('integration_connections').select('*').eq('user_id', userId).eq('status', 'connected').in('category', ['crm', 'accounting'])
  for (const row of (rows || []) as ConnectionRow[]) {
    const action = row.settings?.deal_won as string | undefined
    if (!action || action === 'off' || row.import_only) continue
    // A deal that came from this CRM is not sent back to it.
    if (opts.excludeProvider && opts.excludeProvider === row.provider) continue
    if (row.category === 'crm' && !gate.features.allow_crm_connectors) continue
    if (row.category === 'accounting' && !gate.features.allow_accounting_connectors) continue
    const dedupeKey = `${row.id}:deal:${deal.externalId}:${action}`
    if (!(await logEvent(db, { userId, connectionId: row.id, direction: 'out', event: `deal.${action}`, externalId: deal.externalId, detail: deal.title, dedupeKey }))) continue
    try {
      if (row.category === 'crm') {
        const conn = CRM_CONNECTORS[row.provider]
        if (!conn?.createSaleOrder) continue
        const r = await conn.createSaleOrder(await contextFor(row, db), deal, [{ description: deal.title, quantity: 1, unitPrice: deal.amount?.amount || 0 }])
        await upsertRecord(db, row, 'deal', deal.externalId, { ...deal, saleOrderId: r.externalId, saleOrderNumber: r.number }, { stage: 'won' })
        out.push({ connectionId: row.id, provider: row.provider, externalId: r.externalId })
      } else {
        const inv = await createInvoiceForDeal(db, row, deal, { eInvoice: gate.features.allow_einvoicing && row.settings?.einvoice === true })
        out.push({ connectionId: row.id, provider: row.provider, externalId: inv.externalId })
      }
    } catch (e) {
      await failClaim(db, dedupeKey, errorText(e))
      out.push({ connectionId: row.id, provider: row.provider, error: errorText(e) })
    }
  }
  return out
}

/** Zoho/Odoo won deals → WABEK (until lib/crm/deals.ts exists they go straight to onDealWon's accounting targets). */
export async function pullWonDeals(db: Db, row: ConnectionRow): Promise<number> {
  const conn = CRM_CONNECTORS[row.provider]
  if (!conn?.listWonDeals) return 0
  const since = row.sync_cursor?.deals_since || new Date(Date.now() - 7 * 86400_000).toISOString()
  const startedAt = new Date().toISOString()
  const deals = await conn.listWonDeals(await contextFor(row, db), since)
  for (const d of deals) {
    const { data: prev } = await db.from('integration_records').select('id, local_ref, stage').eq('connection_id', row.id).eq('kind', 'deal').eq('external_id', d.externalId).maybeSingle()
    const done = prev?.stage === 'won' && prev.local_ref
    const localRef = done || await recordWonDealInCrm(db, row, d, prev?.local_ref)
    await upsertRecord(db, row, 'deal', d.externalId, d, { stage: 'won', phone: d.contact?.phone, localRef })
  }
  await saveCursor(db, row, { deals_since: startedAt })
  return deals.length
}

/**
 * A deal won in Zoho / Odoo → a won deal in WABEK's CRM (lib/crm/deals.ts),
 * when the plan includes the CRM. Returns the WABEK deal id, or null.
 */
async function recordWonDealInCrm(db: Db, row: ConnectionRow, d: NormalizedDeal, started?: string | null): Promise<string | null> {
  try {
    const crm = await import('../crm/deals')
    let contactId: string | undefined
    if (d.contact?.phone) contactId = (await upsertContactFromCustomer(db, row.user_id, { phone: d.contact.phone, name: d.contact.name, email: d.contact.email }, { tag: getProvider(row.provider)?.name, ...sourceOf(row) })) || undefined
    // A run that was cut off left the deal open.
    const id = started || (await crm.createDeal(row.user_id, null, {
      title: d.title.slice(0, 200), value: d.amount?.amount ?? 0, ...(d.amount?.currency ? { currency: d.amount.currency } : {}),
      ...(contactId ? { contact_id: contactId } : {}),
    }, { source: row.provider })).id
    // Kept first: the invoice of the won deal reads the customer from here when WABEK has no contact for it.
    await upsertRecord(db, row, 'deal', d.externalId, d, { stage: 'open', phone: d.contact?.phone, localRef: id })
    await crm.updateDeal(row.user_id, null, id, { status: 'won' })
    return id
  } catch (e) {
    // No CRM in the plan, open-deal limit, or CRM tables not migrated: the deal stays in the sync store.
    await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'in', event: 'deal.won', status: 'skipped', externalId: d.externalId, detail: errorText(e) })
    return null
  }
}

/** Connections whose keys were refused: asked again every hour, and back to work once the provider accepts them. */
export async function retryRefused(db: Db, budgetMs = 4000): Promise<number> {
  const until = Date.now() + budgetMs
  const { data: rows } = await db.from('integration_connections').select('*').eq('status', 'error')
    .or(`last_error_at.is.null,last_error_at.lt."${new Date(Date.now() - 3600_000).toISOString()}"`)
    .order('last_error_at', { ascending: true, nullsFirst: true }).limit(5)
  let healed = 0
  for (const row of (rows || []) as ConnectionRow[]) {
    if (Date.now() >= until) break
    try {
      await anyConnector(row.provider)?.verify(await contextFor(row, db))
      await markWorking(db, row)
      await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'sync', event: 'connected' })
      healed++
    } catch (e) { await markError(db, row, e) }
  }
  return healed
}

// ── Cron entry ──────────────────────────────────────────────────────────────
export async function runIntegrationsCron(budgetMs = 20000): Promise<Record<string, number>> {
  const db = supabaseAdmin()
  const started = Date.now()
  const left = () => budgetMs - (Date.now() - started)
  const out: Record<string, number> = { wix: 0, carts: 0, shipments: 0, new_invoices: 0, invoices: 0, reconnected: 0, polled_orders: 0, crm: 0 }
  // Each job has its share of the time, and one that fails does not take the others with it.
  const jobs: Array<[string, number, (db: Db, budget: number) => Promise<number>]> = [
    ['wix', 4000, runWixQueue], ['carts', 4000, processDueCarts], ['shipments', 4000, pollShipments], ['new_invoices', 3000, retryInvoices], ['invoices', 3000, refreshInvoices], ['reconnected', 2000, retryRefused],
  ]
  for (const [name, budget, run] of jobs) {
    try { out[name] = await run(db, Math.min(budget, left())) } catch (e) { console.error(`[integrations cron] ${name}:`, errorText(e)) }
  }
  // Order polling (no webhooks) and CRM sync: least recently synced first.
  const { data: rows } = await db.from('integration_connections').select('*').eq('status', 'connected')
    .in('provider', ['trendyol', 'foodics', 'odoo', 'zoho_crm']).eq('import_only', false)
    .or(`last_sync_at.is.null,last_sync_at.lt."${new Date(Date.now() - 9 * 60_000).toISOString()}"`)
    .order('last_sync_at', { ascending: true, nullsFirst: true }).limit(20)
  for (const row of (rows || []) as ConnectionRow[]) {
    if (left() < 2000) break
    // Before the work: a run that is cut off must not put this connection first again.
    await db.from('integration_connections').update({ last_sync_at: new Date().toISOString() }).eq('id', row.id)
    if (!(await planAllows(db, row))) continue
    const budget = Math.min(8000, left() - 1000)
    try {
      if (row.category === 'crm') {
        const r = await syncCrm(db, row, budget, 50)
        out.crm += r.pushed + r.pulled
      } else {
        out.polled_orders += await pollOrders(db, row, budget)
        if (row.last_error) await markWorking(db, row)
      }
    } catch (e) {
      await markError(db, row, e)
    }
  }
  return out
}
