// COD order confirmation bot (#22): create orders, send the confirmation,
// read the customer's answer, remind, auto-cancel / flag, push the result
// back to the store (WooCommerce REST, Wix eCom).
import axios from 'axios'
import { supabaseAdmin } from '@/lib/supabase'
import { checkLinkDestination } from '@/lib/link-safety'
import { createWixApiClient } from '@/lib/wix-api'
import { resolveProvider } from '@/lib/wa-smart-send'
import { insertCodedNotification } from '@/lib/notification-codes'
import { teamAudience } from '@/lib/team-recipients'
import { namesDate, parseCodReply } from './cod-reply'
import { CUSTOMER_NOT_OPEN, FULL_ACCESS, newContactFields, recipientOutOfScope } from '@/lib/governance/scope'
import {
  type CodAction, codPayload, normalizePhone, parseCodPayload, renderTemplate, formatMoney, scoreOrderRisk,
} from './logic'
import {
  type CodSettings, type DB, type Lang, DEFAULT_COD, LANGS, audit, ensureContact, loadSettings, monthStartIso, openSecret, pickInstance, qwPlan,
  sendBotMessage, storeName, withinLimit,
} from './server'
import { COD_TEXTS, STORE_NOTES } from './texts'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

/** Orders whose decision can be sent to the store they came from. */
export const hasStore = (order: Row) => !!order.external_id && (order.source === 'woocommerce' || order.source === 'wix' || !!STORE_PUSH_HOOKS[order.source])

export const ORDER_SOURCES = ['woocommerce', 'wix', 'api', 'manual', 'salla', 'zid', 'shopify', 'ikas'] as const
export type OrderSource = typeof ORDER_SOURCES[number]

/**
 * Stores pushed through a hook owned by another module (generic: the hook
 * gets the order and the transition and updates the store). Used by the CRM
 * connectors (lib/integrations/cod-hook.ts) for Salla, Zid, Shopify and ikas.
 */
/** Resolves to false when the store has nothing to learn from the decision. */
export type StorePushHook = (db: DB, order: Row, t: OrderTransition | null, note: string) => Promise<boolean>
/** What came out of an action: null = not asked for. `code` says why the message was not sent. */
export interface ActionOutcome { sent: boolean | null; code: string | null; store: 'updated' | 'nothing' | 'failed' | null }
export const noOutcome = (): ActionOutcome => ({ sent: null, code: null, store: null })
const STORE_PUSH_HOOKS: Partial<Record<string, () => Promise<StorePushHook>>> = {
  salla: () => import('@/lib/integrations/cod-hook').then(m => m.pushCodOrderToStore),
  zid: () => import('@/lib/integrations/cod-hook').then(m => m.pushCodOrderToStore),
  shopify: () => import('@/lib/integrations/cod-hook').then(m => m.pushCodOrderToStore),
  ikas: () => import('@/lib/integrations/cod-hook').then(m => m.pushCodOrderToStore),
}

export interface OrderInput {
  source: OrderSource
  external_id?: string | null
  order_number?: string | null
  customer_name?: string | null
  phone: string
  currency?: string | null
  total: number
  items?: { name: string; quantity?: number; price?: number }[]
  shipping_address?: string | null
  payment_method?: 'cod' | 'transfer' | 'other'
  language?: Lang | null
  instance_id?: string | null
  /** false = store only, never message the customer. */
  send_confirmation?: boolean
}

export type CreateOrderResult =
  | { ok: true; order: Row; created: boolean }
  | { ok: false; code: 'invalid_phone' | 'invalid_total' | 'customer_not_open' | 'db_error' | 'not_migrated'; error: string }

const clean = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

/** Validates loose input (API body, store payload) into an OrderInput, or an error string. */
export function parseOrderInput(body: Row, source: OrderSource): OrderInput | string {
  const phone = clean(body.phone ?? body.to ?? body.customer_phone, 40)
  if (!phone) return 'phone is required'
  const total = Number(body.total ?? body.amount)
  if (!Number.isFinite(total) || total < 0 || total > 1e9) return 'total must be a positive number'
  const items = Array.isArray(body.items) ? body.items.slice(0, 50).map((i: Row) => ({
    name: String(i?.name ?? i?.title ?? '').slice(0, 200),
    quantity: Number.isFinite(Number(i?.quantity)) ? Number(i.quantity) : undefined,
    price: Number.isFinite(Number(i?.price)) ? Number(i.price) : undefined,
  })).filter((i: { name: string }) => i.name) : []
  const pm = String(body.payment_method || 'cod').toLowerCase()
  const lang = String(body.language || '').toLowerCase()
  return {
    source,
    external_id: clean(body.external_id ?? body.order_id, 120),
    order_number: clean(body.order_number ?? body.number ?? body.order_id, 60),
    customer_name: clean(body.customer_name ?? body.name, 200),
    phone,
    currency: clean(body.currency, 8)?.toUpperCase() || null,
    total: Math.round(total * 100) / 100,
    items,
    shipping_address: clean(body.shipping_address ?? body.address, 1000),
    payment_method: pm === 'transfer' || pm === 'bank_transfer' ? 'transfer' : pm === 'cod' ? 'cod' : 'other',
    language: (LANGS as string[]).includes(lang) ? (lang as Lang) : null,
    instance_id: clean(body.instance_id, 40),
    send_confirmation: body.send_confirmation === false ? false : true,
  }
}

async function accountLang(db: DB, userId: string, s: CodSettings, order?: Row | null): Promise<Lang> {
  if (order?.language && (LANGS as string[]).includes(order.language)) return order.language
  if (s.language !== 'auto') return s.language
  const { data } = await db.from('users').select('language').eq('id', userId).maybeSingle()
  const l = String(data?.language || 'ar')
  return (LANGS as string[]).includes(l) ? (l as Lang) : 'ar'
}

/** Orders that already used this month's quota. */
async function codSentThisMonth(db: DB, userId: string): Promise<number> {
  const { count } = await db.from('crm_orders').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).not('sent_at', 'is', null).gte('sent_at', monthStartIso())
  return count || 0
}

/** Fake-order signals for a phone in this account. */
export async function orderRisk(db: DB, userId: string, phone: string, total: number, excludeId?: string) {
  const [{ data: blocked }, { data: prior }, { data: recent }] = await Promise.all([
    db.from('crm_phone_blocklist').select('id').eq('user_id', userId).eq('phone', phone).limit(1),
    db.from('crm_orders').select('id, status, status_reason, created_at').eq('user_id', userId).eq('phone', phone).order('created_at', { ascending: false }).limit(50),
    db.from('crm_orders').select('total').eq('user_id', userId).order('created_at', { ascending: false }).limit(100),
  ])
  const others = (prior || []).filter(o => o.id !== excludeId)
  const dayAgo = Date.now() - 86400000
  const totals = (recent || []).map(r => Number(r.total) || 0).filter(n => n > 0)
  return scoreOrderRisk({
    blocklisted: !!blocked?.length,
    // Not the ones the shop cancelled in its store: they say nothing about the customer.
    priorCancelled: others.filter(o => o.status === 'cancelled' && o.status_reason !== 'store_cancelled').length,
    priorNoAnswer: others.filter(o => o.status === 'no_answer').length,
    priorConfirmed: others.filter(o => o.status === 'confirmed' || o.status === 'rescheduled').length,
    ordersLast24h: others.filter(o => Date.parse(o.created_at) > dayAgo).length + 1,
    phoneValid: true,
    total,
    avgTotal: totals.length >= 5 ? totals.reduce((a, b) => a + b, 0) / totals.length : 0,
  })
}

/**
 * Stores an order (idempotent per source + external id) and, for a COD order
 * on an account with the bot on, sends the confirmation right away. Somebody
 * typing an order in cannot do so for a customer outside their access; stores
 * and API clients always can.
 */
export async function createOrder(userId: string, input: OrderInput, actor: { type: 'api' | 'store' | 'user'; id?: string | null }, access = FULL_ACCESS): Promise<CreateOrderResult> {
  const db = supabaseAdmin()
  const settings = await loadSettings(db, userId)
  const s = settings.cod
  const phone = normalizePhone(input.phone, s.default_country_code)
  if (!phone) return { ok: false, code: 'invalid_phone', error: 'The phone number must be in international format (country code first).' }
  if (!Number.isFinite(input.total) || input.total < 0) return { ok: false, code: 'invalid_total', error: 'Invalid total' }

  if (input.external_id) {
    const { data: existing, error } = await db.from('crm_orders').select('*').eq('user_id', userId).eq('source', input.source).eq('external_id', input.external_id).maybeSingle()
    if (error) return { ok: false, code: 'db_error', error: error.message }
    if (existing) return { ok: true, order: existing, created: false }
  }

  if (actor.type === 'user' && await recipientOutOfScope(access, { phone })) return { ok: false, ...CUSTOMER_NOT_OPEN }
  const contactId = await ensureContact(db, userId, phone, input.customer_name, {
    ...newContactFields(access),
    ...(input.source === 'manual' || input.source === 'api' ? { source: input.source } : { source: 'store', source_detail: { store: input.source, order: input.order_number || input.external_id || '' } }),
  })
  const risk = await orderRisk(db, userId, phone, input.total)
  const plan = await qwPlan(userId)
  const isCod = (input.payment_method || 'cod') === 'cod'
  const sourceOn = input.source === 'manual' || s.sources[input.source as 'woocommerce' | 'wix' | 'api'] !== false

  let status = 'not_required'
  let reason: string | null = null
  if (isCod && s.enabled && sourceOn && input.send_confirmation !== false) {
    if (!plan.features.allow_cod_confirm) { status = 'failed'; reason = 'plan' }
    else if (!withinLimit(plan.limits.max_cod_orders_month, await codSentThisMonth(db, userId))) { status = 'failed'; reason = 'quota' }
    else if (risk.reasons.includes('blocklist')) { status = 'flagged'; reason = 'blocklist' }
    else if (risk.level === 'high' && s.flag_high_risk) { status = 'flagged'; reason = 'high_risk' }
    else status = 'pending'
  }

  const row = {
    user_id: userId, source: input.source, external_id: input.external_id || null,
    order_number: input.order_number || input.external_id || null,
    contact_id: contactId, instance_id: input.instance_id || s.instance_id || null,
    customer_name: input.customer_name || null, phone,
    currency: input.currency || s.currency || null, total: input.total, items: input.items || [],
    shipping_address: input.shipping_address || null, payment_method: input.payment_method || 'cod',
    status, status_reason: reason, send_error: reason === 'plan' || reason === 'quota' ? reason : null,
    risk_score: risk.score, risk_reasons: risk.reasons, language: input.language || null,
  }
  const { data: order, error } = await db.from('crm_orders').insert(row).select('*').single()
  if (error) {
    if (error.code === '23505' && input.external_id) {
      const { data: again } = await db.from('crm_orders').select('*').eq('user_id', userId).eq('source', input.source).eq('external_id', input.external_id).maybeSingle()
      if (again) return { ok: true, order: again, created: false }
    }
    const missing = /does not exist|schema cache/i.test(error.message || '')
    return { ok: false, code: missing ? 'not_migrated' : 'db_error', error: error.message }
  }
  await audit(db, { userId, entity: 'order', entityId: order.id, action: 'created', actorType: actor.type, actorId: actor.id, detail: { source: input.source, status, risk: risk.score, reason } })

  if (status === 'pending') {
    return { ok: true, order: (await sendConfirmation(db, order, s)).order || order, created: true }
  }
  return { ok: true, order, created: true }
}

function itemsBlock(items: unknown, currency: string | null): string {
  if (!Array.isArray(items) || !items.length) return ''
  const lines = items.slice(0, 8).map((i: Row) => `• ${i.quantity && i.quantity !== 1 ? `${i.quantity} × ` : ''}${i.name}${i.price ? ` — ${formatMoney(i.price, currency)}` : ''}`)
  if (items.length > 8) lines.push('…')
  return lines.join('\n') + '\n\n'
}

/**
 * Sends (or re-sends as a reminder) the confirmation for an order. `order` is
 * the updated order, or null when nothing was stored; `code` why nothing was sent.
 */
export async function sendConfirmation(db: DB, order: Row, s: CodSettings, opts: { reminder?: boolean } = {}): Promise<{ order: Row | null; sent: boolean; code: string | null }> {
  const instance = await pickInstance(db, order.user_id, order.instance_id || s.instance_id)
  const now = new Date().toISOString()
  if (!instance) {
    // Without a number for the reminder the question is still open.
    const { data } = opts.reminder ? { data: null }
      : await db.from('crm_orders').update({ status: 'failed', status_reason: 'no_number', send_error: 'no_number', updated_at: now }).eq('id', order.id).eq('status', order.status).select('*').maybeSingle()
    await audit(db, { userId: order.user_id, entity: 'order', entityId: order.id, action: 'send_failed', detail: { error: 'no_number' } })
    return { order: data, sent: false, code: 'no_number' }
  }
  const lang = await accountLang(db, order.user_id, s, order)
  const vars = {
    name: order.customer_name || '', order_number: order.order_number || '', total: formatMoney(order.total, order.currency),
    items: itemsBlock(order.items, order.currency), store: await storeName(db, order.user_id),
  }
  const base = renderTemplate(s.message[lang] || COD_TEXTS.confirm_request[lang], vars)
  const waWeb = resolveProvider(instance) === 'wa_web'
  const options = s.allow_reschedule ? COD_TEXTS.options_numbered[lang] : COD_TEXTS.options_numbered_no_reschedule[lang]
  const body = [opts.reminder ? COD_TEXTS.reminder_prefix[lang] : '', base, waWeb ? options : ''].filter(Boolean).join('\n\n')
  const actions: CodAction[] = s.allow_reschedule ? ['confirm', 'cancel', 'reschedule'] : ['confirm', 'cancel']
  const titles = { confirm: COD_TEXTS.btn_confirm[lang], cancel: COD_TEXTS.btn_cancel[lang], reschedule: COD_TEXTS.btn_reschedule[lang] }
  const r = await sendBotMessage({
    db, userId: order.user_id, instance, to: order.phone, text: body, contactId: order.contact_id,
    buttons: actions.map(a => ({ id: codPayload(order.id, a), title: titles[a] })),
    template: s.template_name ? {
      name: s.template_name, language: s.template_language || null,
      bodyParams: [vars.name || '-', vars.order_number || '-', vars.total],
      buttonPayloads: actions.map(a => codPayload(order.id, a)),
    } : undefined,
    source: 'cod_confirmation',
  })
  const patch: Row = { updated_at: now, instance_id: instance.id }
  let status: string | null = null
  if (r.messageId) {
    patch.wa_message_id = r.messageId
    patch.send_error = null
    if (opts.reminder) patch.reminder_sent_at = now
    else { status = 'awaiting_reply'; patch.sent_at = now }
  } else {
    patch.send_error = (r.error || 'send_failed').slice(0, 300)
    if (opts.reminder) patch.reminder_sent_at = now // do not retry the reminder every minute
    else status = 'failed'
  }
  // Decided while the message was on its way: that status stays.
  let { data } = status ? await db.from('crm_orders').update({ ...patch, status, status_reason: patch.send_error }).eq('id', order.id).eq('status', order.status).select('*').maybeSingle() : { data: null }
  if (!data) ({ data } = await db.from('crm_orders').update(patch).eq('id', order.id).select('*').maybeSingle())
  await audit(db, {
    userId: order.user_id, entity: 'order', entityId: order.id,
    action: r.messageId ? (opts.reminder ? 'reminder_sent' : 'confirmation_sent') : 'send_failed',
    detail: { method: r.method || null, error: patch.send_error },
  })
  return { order: data, sent: !!r.messageId, code: patch.send_error }
}

async function replyToCustomer(db: DB, order: Row, s: CodSettings, key: 'ack_confirmed' | 'ack_cancelled' | 'ask_date' | 'ack_rescheduled' | 'late_answer', date?: string): Promise<Pick<ActionOutcome, 'sent' | 'code'>> {
  const failed = async (code: string) => {
    await audit(db, { userId: order.user_id, entity: 'order', entityId: order.id, action: 'send_failed', detail: { error: code } })
    return { sent: false, code }
  }
  const instance = await pickInstance(db, order.user_id, order.instance_id)
  if (!instance) return failed('no_number')
  const lang = await accountLang(db, order.user_id, s, order)
  const text = renderTemplate(COD_TEXTS[key][lang], { order_number: order.order_number || '', date: date || '' })
  const r = await sendBotMessage({ db, userId: order.user_id, instance, to: order.phone, text, contactId: order.contact_id, source: 'cod_confirmation' })
  return r.messageId ? { sent: true, code: null } : failed((r.error || 'send_failed').slice(0, 300))
}

export type OrderTransition = 'confirm' | 'cancel' | 'reschedule_request' | 'rescheduled' | 'no_answer' | 'flag' | 'not_required' | 'mark_paid' | 'mark_unpaid'

/** The customer can still answer: waiting, or on hold because the answer did not come in time or was not clear. */
const ANSWERABLE = ['pending', 'awaiting_reply', 'reschedule_requested', 'no_answer', 'flagged']
/** What a payment settles. Not the wish for another delivery date: that stays with the team. */
const SETTLED_BY_PAYMENT = ['pending', 'awaiting_reply', 'failed', 'flagged']

/**
 * Applies a decision to an order (customer reply, team action, store, timeout),
 * writes the audit entry, answers the customer and queues the store update.
 * Null when somebody else decided the order in the meantime: nothing was done.
 */
export async function applyOrderAction(db: DB, order: Row, t: OrderTransition, ctx: {
  settings: CodSettings; actorType: 'customer' | 'user' | 'system' | 'api' | 'store'; actorId?: string | null
  notifyCustomer?: boolean; replyText?: string | null; date?: string | null; reason?: string | null
  /** Filled in with what happened to the customer's message and the store. */
  outcome?: ActionOutcome
}): Promise<Row | null> {
  const now = new Date().toISOString()
  const patch: Row = { updated_at: now }
  switch (t) {
    case 'confirm': patch.status = 'confirmed'; break
    case 'cancel': patch.status = 'cancelled'; break
    case 'reschedule_request': patch.status = 'reschedule_requested'; break
    case 'rescheduled': patch.status = 'rescheduled'; patch.rescheduled_to = (ctx.date || '').slice(0, 200); break
    case 'no_answer': patch.status = 'no_answer'; break
    case 'flag': patch.status = 'flagged'; break
    case 'not_required': patch.status = 'not_required'; break
    case 'mark_paid': patch.payment_status = 'paid'; patch.paid_at = now; break
    case 'mark_unpaid':
      patch.payment_status = 'unpaid'; patch.paid_at = null
      // Only the payment had answered the question: it is open again. With no time left for an answer, a person decides.
      if (order.status === 'confirmed' && order.status_reason === 'paid') {
        const hours = ctx.settings.auto_cancel_after_hours
        patch.status = order.sent_at && (!hours || Date.now() - Date.parse(order.sent_at) < hours * 3600000) ? 'awaiting_reply' : 'flagged'
      }
      break
  }
  if (patch.status) patch.status_reason = ctx.reason ? ctx.reason.slice(0, 300) : null
  if (ctx.actorType === 'customer') { patch.replied_at = now; if (ctx.replyText) patch.reply_text = ctx.replyText.slice(0, 500) }
  const unsent = ['pending', 'failed'].includes(order.store_sync_status)
  const storeRelevant = ['confirm', 'cancel', 'rescheduled', 'no_answer'].includes(t)
    || (t === 'mark_paid' && !unsent) // a decision the store has not received yet goes first
  if (storeRelevant && ctx.settings.push_to_store && hasStore(order)) {
    patch.store_sync_status = 'pending'
    patch.store_sync_attempts = 0
    patch.store_sync_error = null
  } else if (patch.status && unsent) {
    patch.store_sync_status = 'none' // the older decision is no longer true
    patch.store_sync_error = null
  }

  const save = async (p: Row, statuses?: string[]): Promise<Row | null> => {
    let q = db.from('crm_orders').update(p).eq('id', order.id).eq('user_id', order.user_id)
    if (statuses) q = q.in('status', statuses)
    // Nothing automatic goes over a payment that just arrived.
    if (ctx.actorType === 'system' && t !== 'flag') q = q.eq('payment_status', 'unpaid')
    const { data, error } = await q.select('*').maybeSingle()
    if (error) throw error
    return data as Row | null
  }
  const only = ctx.actorType === 'customer' ? ANSWERABLE : ctx.actorType === 'system' && patch.status ? [order.status] : undefined
  const updated = (t === 'mark_paid' && order.status_reason !== 'no_date' && await save({ ...patch, status: 'confirmed', status_reason: 'paid' }, SETTLED_BY_PAYMENT)) || await save(patch, only)
  if (!updated) return null
  await audit(db, { userId: order.user_id, entity: 'order', entityId: order.id, action: t, actorType: ctx.actorType, actorId: ctx.actorId, detail: { from: order.status, to: updated.status, reply: ctx.replyText || null, date: ctx.date || null, reason: ctx.reason || null } })

  // The courier's stop follows its order (cancelled, paid).
  try { await (await import('@/lib/delivery/server')).followOrder(String(order.user_id), 'cod', String(order.id)) } catch (e) { console.error('[cod] delivery:', (e as Error)?.message) }

  if (ctx.notifyCustomer) {
    const key = ({ confirm: 'ack_confirmed', cancel: 'ack_cancelled', reschedule_request: 'ask_date', rescheduled: 'ack_rescheduled' } as const)[t as string]
    const told = key ? await replyToCustomer(db, updated, ctx.settings, key, ctx.date || '') : null
    if (told && ctx.outcome) Object.assign(ctx.outcome, told)
  }
  // CRM growth: a paid COD order counts as a purchase (points, referrals, review request, cart recovery).
  if (t === 'mark_paid') try { await (await import('@/lib/growth/purchase')).recordPurchase({ userId: String(order.user_id), phone: String(updated.phone || ''), name: (updated.customer_name as string) || null, amount: Number(updated.total) || 0, currency: (updated.currency as string) || null, orderRef: updated.external_id ? `${updated.source}:${updated.external_id}` : `cod:${updated.id}`, source: 'commerce' }) } catch (e) { console.error('[cod] growth purchase hook:', (e as Error)?.message) }
  if (patch.store_sync_status === 'pending') {
    const synced = await syncOrderToStore(db, updated, ctx.settings, t).catch(() => null)
    if (ctx.outcome) ctx.outcome.store = storeOutcome(synced)
    return synced || updated
  }
  return updated
}

/** What the last store update came to. */
export const storeOutcome = (order: Row | null): ActionOutcome['store'] =>
  order?.store_sync_status === 'synced' ? 'updated' : order?.store_sync_status === 'none' ? 'nothing' : 'failed'

/** What happened to an order outside the chat. */
export interface StoreNews { cancelled?: boolean; refunded?: boolean; paid?: boolean; shipped?: boolean }

/**
 * The store, the courier or an API client says the order is cancelled, paid or
 * on its way: the question to the customer ends here. The customer gets no
 * message about it and nothing goes back to the store.
 */
export async function applyStoreNews(db: DB, order: Row, news: StoreNews, by: { actorType: 'store' | 'api' | 'user'; actorId?: string | null } = { actorType: 'store' }): Promise<Row> {
  const ctx = { ...by, settings: { ...(await loadSettings(db, order.user_id)).cod, push_to_store: false } }
  // Money back for an order that was confirmed and sent is a return, not a cancellation.
  if (news.cancelled || (news.refunded && [...ANSWERABLE, 'failed'].includes(order.status))) {
    // Our own cancellation of an unanswered order comes back from the store as news.
    const echo = order.status_reason === 'no_answer_cancelled' && ['pending', 'synced'].includes(order.store_sync_status)
    if (order.status === 'cancelled' || echo) return order
    return (await applyOrderAction(db, order, 'cancel', { ...ctx, reason: order.status === 'no_answer' ? 'no_answer_cancelled' : 'store_cancelled' })) || order
  }
  let o = order
  if (news.paid && o.payment_status !== 'paid') o = (await applyOrderAction(db, o, 'mark_paid', ctx)) || o
  if (news.shipped && !['confirmed', 'rescheduled', 'cancelled', 'not_required'].includes(o.status)) o = (await applyOrderAction(db, o, 'not_required', { ...ctx, reason: 'store_shipped' })) || o
  return o
}

/** The same for the order of a connected store, found by the store's own order id. */
export async function applyStoreNewsFor(userId: string, source: OrderSource, externalId: string, news: StoreNews): Promise<void> {
  if (!externalId || !Object.values(news).some(Boolean)) return
  const db = supabaseAdmin()
  const { data, error } = await db.from('crm_orders').select('*').eq('user_id', userId).eq('source', source).eq('external_id', externalId).maybeSingle()
  if (error) throw error
  if (data) await applyStoreNews(db, data, news)
}

/** The last message this chat's number sent to the customer. */
async function lastSent(db: DB, p: { userId: string; contactId?: string | null; instanceId?: string | null }): Promise<string | null> {
  if (!p.contactId) return null
  let q = db.from('messages').select('wa_message_id').eq('user_id', p.userId).eq('contact_id', p.contactId).eq('direction', 'outbound')
  if (p.instanceId) q = q.eq('instance_id', p.instanceId)
  const { data } = await q.order('created_at', { ascending: false }).limit(1)
  return (data?.[0]?.wa_message_id as string) || null
}

/** Cancelled after the time-out: the only "no answer" that is final. On hold means that a late answer still counts. */
const canAnswer = (o: Row) => ANSWERABLE.includes(o.status) && (!['no_answer', 'flagged'].includes(o.status) || (!!o.sent_at && o.status_reason !== 'no_answer_cancelled'))
const awaitsDate = (o: Row) => o.status === 'reschedule_requested' || (o.status === 'flagged' && o.status_reason === 'no_date')

/**
 * Inbound hook: a reply (button or text) to a pending confirmation. Returns
 * true when the message was the answer (the bots then stay quiet). A typed "1",
 * "ok" or "no" is only an answer when the confirmation was the last message of
 * the chat; after anything else (a bot's menu, somebody of the team) the button
 * or a word that names the decision is needed.
 */
export async function handleCodInbound(p: {
  userId: string; from: string; text: string | null; buttonPayload?: string | null; buttonText?: string | null
  contactId?: string | null; instanceId?: string | null
}): Promise<boolean> {
  const db = supabaseAdmin()
  const payload = parseCodPayload(p.buttonPayload)
  const phone = normalizePhone(p.from) || String(p.from || '').replace(/\D/g, '')
  if (!phone && !payload) return false
  let order: Row | null = null, asked = true
  if (payload) {
    const { data } = await db.from('crm_orders').select('*').eq('id', payload.orderId).eq('user_id', p.userId).maybeSingle()
    order = data
  } else {
    const since = new Date(Date.now() - 7 * 86400000).toISOString()
    const { data, error } = await db.from('crm_orders').select('*').eq('user_id', p.userId).eq('phone', phone)
      .gte('sent_at', since).order('sent_at', { ascending: false }).limit(20)
    if (error) return false // table missing → not our message
    if (!data?.length) return false
    const last = await lastSent(db, { ...p, contactId: p.contactId || data[0].contact_id })
    const question = last ? data.find((o: Row) => o.wa_message_id === last) : null
    asked = !!question
    order = question || data.find((o: Row) => ['awaiting_reply', 'reschedule_requested'].includes(o.status)) || data.find(canAnswer) || null
  }
  if (!order) return false

  const settings = (await loadSettings(db, p.userId)).cod
  const said = p.text || p.buttonText || ''
  const read = { allowReschedule: settings.allow_reschedule, named: !asked }
  if (!canAnswer(order)) {
    const wish = payload?.action || parseCodReply(said, read)
    if (!wish) return false
    await lateAnswer(db, order, wish, said, settings)
    return true
  }
  const answer = async (t: OrderTransition, date?: string) =>
    !!(await applyOrderAction(db, order!, t, { settings, actorType: 'customer', notifyCustomer: true, replyText: said, date })) || !!payload
  if (awaitsDate(order) && !payload) {
    if (parseCodReply(said, { explicit: true, named: !asked && order.status === 'flagged' }) === 'cancel') return answer('cancel')
    const date = said.trim()
    return date.length <= 200 && namesDate(date) ? answer('rescheduled', date) : false
  }
  const action = payload?.action || parseCodReply(said, read) || parseCodReply(p.buttonText || '', read)
  if (action) return answer(action === 'reschedule' ? 'reschedule_request' : action)
  // Neither yes nor no (or a voice note, a photo): the reminder asks once more, then the team decides.
  if (!p.buttonPayload) {
    const now = new Date().toISOString()
    await db.from('crm_orders').update({ ...(said ? { reply_text: said.slice(0, 500) } : {}), replied_at: now, updated_at: now }).eq('id', order.id).eq('user_id', p.userId).eq('status', 'awaiting_reply')
  }
  return false
}

/** The answer came when the order was already decided: the customer hears so and the team is told, once a day. */
async function lateAnswer(db: DB, order: Row, wish: CodAction, said: string, settings: CodSettings): Promise<void> {
  const isSo = wish === 'confirm' ? ['confirmed', 'rescheduled'].includes(order.status) : wish === 'cancel' && (order.status === 'cancelled' || order.status_reason === 'no_answer_cancelled')
  if (isSo) return
  const { data: told } = await db.from('crm_qw_audit').select('id').eq('user_id', order.user_id).eq('entity_id', order.id).eq('action', 'late_answer')
    .gte('created_at', new Date(Date.now() - 86400000).toISOString()).limit(1)
  const now = new Date().toISOString()
  await db.from('crm_orders').update({ reply_text: said.slice(0, 500) || null, replied_at: now, updated_at: now }).eq('id', order.id).eq('user_id', order.user_id)
  await audit(db, { userId: order.user_id, entity: 'order', entityId: order.id, action: 'late_answer', actorType: 'customer', detail: { wish, reply: said.slice(0, 500), status: order.status } })
  if (told?.length) return
  await tellTeam(order, 'cod_late_answer', { reply: said.slice(0, 100) || wish })
  await replyToCustomer(db, order, settings, 'late_answer')
}

/* ── Store sync ──────────────────────────────────────────────────────────── */

const MAX_SYNC_ATTEMPTS = 6

function wooStatusFor(order: Row, t: OrderTransition | null, s: CodSettings): string | null {
  const status = t === 'confirm' || t === 'rescheduled' ? 'confirmed' : t === 'cancel' ? 'cancelled' : t === 'no_answer' ? 'no_answer' : t ? null : order.status
  if (status === 'confirmed' || status === 'rescheduled') return s.woo_status_confirmed
  if (status === 'cancelled') return s.woo_status_cancelled
  if (status === 'no_answer') return s.no_answer_action === 'cancel' ? s.woo_status_cancelled : s.woo_status_no_answer
  return null
}

/** The note for the store's order; null while nothing is decided. */
export function noteFor(order: Row, t: OrderTransition | null, s: CodSettings): string | null {
  const decided = (['confirmed', 'rescheduled', 'cancelled', 'no_answer'] as const).find(status => status === order.status)
  const kind = t === 'mark_paid' ? 'paid' : decided || (order.payment_status === 'paid' ? 'paid' : null)
  return kind && renderTemplate(STORE_NOTES[kind], { date: order.rescheduled_to || '', hours: s.auto_cancel_after_hours, total: formatMoney(order.total, order.currency), reference: '-' })
}

/** WooCommerce REST API v3: order status + private note. */
export async function wooUpdateOrder(cfg: { url: string; key: string; secret: string }, orderId: string, status: string | null, note: string | null): Promise<void> {
  const checked = checkLinkDestination(cfg.url)
  if ('reason' in checked || !checked.url.startsWith('https://')) throw new Error('store_url_invalid')
  const base = checked.url.replace(/\/+$/, '')
  const client = axios.create({ baseURL: `${base}/wp-json/wc/v3`, auth: { username: cfg.key, password: cfg.secret }, timeout: 8000, maxRedirects: 0 })
  const id = encodeURIComponent(orderId)
  if (status) await client.put(`/orders/${id}`, { status })
  if (note) await client.post(`/orders/${id}/notes`, { note, customer_note: false })
}

/**
 * Wix eCom: cancel the order (Cancel Order) and leave a merchant comment
 * (Add Activity). Endpoint shapes follow the Wix eCom Orders v1 REST API —
 * VERIFY against dev.wix.com with a live installation before relying on it.
 */
export async function wixUpdateOrder(db: DB, userId: string, orderId: string, cancel: boolean, note: string): Promise<void> {
  const { data: link } = await db.from('wix_user_links').select('wix_instance_id').eq('user_id', userId).limit(1).maybeSingle()
  if (!link?.wix_instance_id) throw new Error('wix_not_connected')
  const { data: install } = await db.from('wix_installations').select('*').eq('wix_instance_id', link.wix_instance_id).maybeSingle()
  const api = createWixApiClient({ instanceId: link.wix_instance_id, storedToken: install?.access_token, metaSiteId: install?.meta_site_id })
  if (!api.canCall()) throw new Error('wix_app_not_configured')
  const id = encodeURIComponent(orderId)
  if (cancel) {
    const r = await api.post(`/ecom/v1/orders/${id}/cancel`, { sendOrderCanceledEmail: false, restockAllItems: true }, { timeoutMs: 6000 })
    if (!r.ok) throw new Error(`wix_cancel_${r.status}`)
  }
  const n = await api.post(`/ecom/v1/orders/${id}/activity`, { activity: { merchantComment: { message: note } } }, { timeoutMs: 6000 })
  if (!n.ok) throw new Error(`wix_note_${n.status}`)
}

/** Pushes the order's current state to its store. Returns the updated row. */
export async function syncOrderToStore(db: DB, order: Row, s: CodSettings, t: OrderTransition | null = null): Promise<Row | null> {
  const now = new Date().toISOString()
  // Confirmed only by the payment: the store gets the note about it, not a new status.
  if (!t && order.status_reason === 'paid') t = 'mark_paid'
  const nothing = () => done({ store_sync_status: 'none', store_sync_error: null })
  const done = async (patch: Row) => {
    const { data } = await db.from('crm_orders').update({ ...patch, updated_at: now }).eq('id', order.id).select('*').maybeSingle()
    await audit(db, { userId: order.user_id, entity: 'order', entityId: order.id, action: patch.store_sync_status === 'synced' ? 'store_synced' : patch.store_sync_status === 'none' ? 'store_nothing' : 'store_sync_failed', detail: { error: patch.store_sync_error || null } })
    return data
  }
  const attempts = (order.store_sync_attempts || 0) + 1
  try {
    const note = noteFor(order, t, s)
    if (!note) return nothing()
    if (order.source === 'woocommerce') {
      const settings = await loadSettings(db, order.user_id)
      const secret = openSecret(order.user_id, 'woo_secret', settings.raw?.woo_consumer_secret_enc)
      if (!settings.woo.store_url || !settings.woo.consumer_key || !secret) return done({ store_sync_status: 'failed', store_sync_error: 'woo_not_configured', store_sync_attempts: MAX_SYNC_ATTEMPTS })
      await wooUpdateOrder({ url: settings.woo.store_url, key: settings.woo.consumer_key, secret }, order.external_id, t === 'mark_paid' ? null : wooStatusFor(order, t, s), note)
    } else if (order.source === 'wix') {
      const cancel = order.status === 'cancelled' || (order.status === 'no_answer' && s.no_answer_action === 'cancel')
      await wixUpdateOrder(db, order.user_id, order.external_id, t !== 'mark_paid' && cancel, note)
    } else if (STORE_PUSH_HOOKS[order.source]) {
      const hook = await STORE_PUSH_HOOKS[order.source]!()
      if (!(await hook(db, order, t, note))) return nothing()
    } else {
      return done({ store_sync_status: 'unsupported' })
    }
    return done({ store_sync_status: 'synced', store_sync_error: null, store_synced_at: now, store_sync_attempts: attempts })
  } catch (e: any) {
    const status = e?.response?.status
    const msg = (status ? `http_${status}` : e?.message || 'sync_failed').slice(0, 200)
    // 4xx (bad credentials, order missing) will not fix itself: stop retrying.
    const permanent = (status >= 400 && status < 500 && status !== 429) || ['store_url_invalid', 'wix_not_connected', 'wix_app_not_configured'].includes(e?.message)
    return done({ store_sync_status: 'failed', store_sync_error: msg, store_sync_attempts: permanent ? MAX_SYNC_ATTEMPTS : attempts })
  }
}

/* ── Scheduled work (every few minutes) ──────────────────────────────────── */

/** What the team hears about an order: `cod_order_decide` = the answer was no clear yes, no or date; `cod_late_answer` = it came after the decision. */
async function tellTeam(order: Row, code: 'cod_order_decide' | 'cod_late_answer' = 'cod_order_decide', extra: { reply?: string } = {}) {
  const number = order.order_number || String(order.id).slice(0, 8)
  const members = await teamAudience(order.user_id, 'orders', order.instance_id).catch(() => null)
  for (const userId of [order.user_id as string, ...Array.from(members?.allowed || [])]) {
    await insertCodedNotification({
      userId, type: 'warning', code, params: { number, customer: order.customer_name || `+${order.phone}`, ...extra },
      ...(code === 'cod_late_answer' ? {
        title: `Late answer for order #${number}`,
        body: `${order.customer_name || `+${order.phone}`} answered “${extra.reply}” after the order was already decided.`,
      } : {
        title: `Order #${number} needs your decision`,
        body: `${order.customer_name || `+${order.phone}`} replied on WhatsApp, but did not clearly confirm, cancel or give a delivery date.`,
      }),
      link: '/dashboard/crm/cod',
    })
  }
}

/** A row of crm_cod_due: every account's longest waiting order comes before anybody's second. */
interface DueOrder { todo: 'reminder' | 'no_answer' | 'no_date' | 'unclear_reply' | 'store_update'; late: boolean; order_row: Row }

export async function runCodJobs(budgetMs = 20000): Promise<{ reminders: number; timeouts: number; review: number; synced: number }> {
  const db = supabaseAdmin()
  const started = Date.now()
  const out = { reminders: 0, timeouts: 0, review: 0, synced: 0 }
  const settings = new Map<string, Promise<CodSettings>>()
  const settingsOf = (userId: string) => {
    if (!settings.has(userId)) settings.set(userId, loadSettings(db, userId).then(r => r.cod))
    return settings.get(userId)!
  }

  const work = async ({ todo, late, order_row: order }: DueOrder) => {
    const s = await settingsOf(order.user_id)
    if (todo === 'reminder') {
      // Claimed first: a second run, or an answer in this moment, must not lead to another message.
      const { data: mine } = await db.from('crm_orders').update({ reminder_sent_at: new Date().toISOString() }).eq('id', order.id).eq('user_id', order.user_id)
        .eq('status', 'awaiting_reply').eq('payment_status', 'unpaid').is('reminder_sent_at', null).select('*').maybeSingle()
      if (!mine) return
      await sendConfirmation(db, mine, s, { reminder: true })
      out.reminders++
    } else if (todo === 'no_answer') {
      // 'cancel' cancels the store order; 'flag' only puts it on hold with a note. Days late (the job did not
      // run), the shop has long decided in its store: only the question is closed then.
      const reason = s.no_answer_action === 'cancel' && !late ? 'no_answer_cancelled' : 'no_answer_flagged'
      if (await applyOrderAction(db, order, 'no_answer', { settings: late ? { ...s, push_to_store: false } : s, actorType: 'system', reason })) out.timeouts++
    } else if (todo === 'store_update') {
      if ((await syncOrderToStore(db, order, s))?.store_sync_status === 'synced') out.synced++
    } else if (await applyOrderAction(db, order, 'flag', { settings: s, actorType: 'system', reason: todo })) {
      out.review++
      if (!late) await tellTeam(order)
    }
  }

  const seen = new Set<string>()
  while (Date.now() - started < budgetMs) {
    const { data, error } = await db.rpc('crm_cod_due', { p_reminder_minutes: DEFAULT_COD.reminder_after_minutes, p_give_up_hours: DEFAULT_COD.auto_cancel_after_hours, p_sync_attempts: MAX_SYNC_ATTEMPTS, p_limit: 100 })
    if (error) throw error
    const due = ((data || []) as DueOrder[]).filter(d => !seen.has(`${d.todo}:${d.order_row.id}`))
    if (!due.length) break
    for (let i = 0; i < due.length && Date.now() - started < budgetMs; i += 5) {
      await Promise.all(due.slice(i, i + 5).map(d => {
        seen.add(`${d.todo}:${d.order_row.id}`)
        return work(d).catch(e => console.error(`[cod] ${d.todo} ${d.order_row.id}:`, (e as Error)?.message))
      }))
    }
  }
  return out
}
