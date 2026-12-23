// Payment links and local payment methods for orders. Server-side only.
//
// Provider keys are the ACCOUNT's own (Commerce → Settings → Payments), stored
// in commerce_payment_accounts: secret fields AES-256-GCM encrypted with
// lib/secret-box.ts (AAD commerce_payment_accounts:<user>:<provider>), plain
// config in `config`. Each provider account has a random webhook token:
//   <app>/api/commerce/webhooks/<provider>/<token>
import { randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { encryptSecret, decryptSecret } from '@/lib/secret-box'
import { appBaseUrl } from '@/lib/email'
import { PROVIDERS, isPaymentProvider, MANUAL_METHODS, type PaymentMethod, type PaymentProvider, type ManualMethod } from '../constants'
import { formatMoney, roundMoney, settledAmount, toNumber } from '../money'
import { messageText, renderText, normLang } from '../status'
import { assertNotOnHold, getOrder, recordPayment, logEvent, settleInstallments, CommerceError, type OrderRow } from '../orders'
import { getCommerceSettings, type DB } from '../settings'
import { sendText } from '../messaging'
import type { ProviderAccount, ProviderAdapter, WebhookInput, PaymentEvent } from './types'
import { ProviderError } from './types'
import { stripeAdapter } from './stripe'
import { paymobAdapter } from './paymob'
import { iyzicoAdapter } from './iyzico'
import { fawryAdapter } from './fawry'
import { moyasarAdapter } from './moyasar'
import { tabbyAdapter, tamaraAdapter } from './bnpl'

export const ADAPTERS: Record<PaymentProvider, ProviderAdapter> = {
  stripe: stripeAdapter, paymob: paymobAdapter, iyzico: iyzicoAdapter, fawry: fawryAdapter,
  moyasar: moyasarAdapter, tabby: tabbyAdapter, tamara: tamaraAdapter,
}

export const accountAad = (userId: string, provider: string) => `commerce_payment_accounts:${userId}:${provider}`

export function encryptAccountSecrets(userId: string, provider: string, secrets: Record<string, string>): string {
  return encryptSecret(JSON.stringify(secrets), accountAad(userId, provider))
}

export function decryptAccountSecrets(userId: string, provider: string, stored: unknown): Record<string, string> {
  const plain = decryptSecret(stored, accountAad(userId, provider))
  if (!plain) return {}
  try {
    const o = JSON.parse(plain)
    return o && typeof o === 'object' ? (o as Record<string, string>) : {}
  } catch { return {} }
}

export const newWebhookToken = () => randomBytes(18).toString('hex')

export function webhookUrl(provider: string, token: string): string {
  return `${appBaseUrl()}/api/commerce/webhooks/${provider}/${token}`
}

function toAccount(row: Record<string, any>): ProviderAccount {
  return {
    id: row.id, user_id: row.user_id, provider: row.provider, test_mode: row.test_mode === true,
    secrets: decryptAccountSecrets(row.user_id, row.provider, row.secrets),
    config: row.config && typeof row.config === 'object' ? row.config : {},
    webhook_token: row.webhook_token,
  }
}

export async function loadAccount(db: DB, userId: string, provider: PaymentProvider): Promise<ProviderAccount | null> {
  const { data } = await db.from('commerce_payment_accounts').select('*').eq('user_id', userId).eq('provider', provider).eq('is_active', true).maybeSingle()
  return data ? toAccount(data) : null
}

/** Masked view of the account's providers for the settings page. */
export async function listAccounts(db: DB, userId: string) {
  const { data, error } = await db.from('commerce_payment_accounts').select('*').eq('user_id', userId)
  if (error) throw error
  return (data || []).map(row => {
    const secrets = decryptAccountSecrets(row.user_id, row.provider, row.secrets)
    const prov = String(row.provider)
    const info = isPaymentProvider(prov) ? PROVIDERS[prov] : null
    return {
      provider: row.provider, is_active: row.is_active, test_mode: row.test_mode, config: row.config || {},
      secrets_set: Object.fromEntries((info?.secretFields || []).map((f: string) => [f, secrets[f] ? `••••${String(secrets[f]).slice(-4)}` : null])),
      webhook_url: webhookUrl(row.provider, row.webhook_token),
      verified_at: row.verified_at, last_event_at: row.last_event_at, verified: info?.verified ?? false,
    }
  })
}

/** Orders that waited for a payment link go back to unpaid once none of their payments is open any more. */
export async function releasePending(db: DB, orderIds: string[]): Promise<void> {
  const ids = [...new Set(orderIds)]
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100)
    const { data, error } = await db.from('commerce_payments').select('order_id').in('order_id', part).eq('status', 'pending')
    if (error) throw error
    const open = new Set((data || []).map(p => p.order_id))
    const free = part.filter(id => !open.has(id))
    if (!free.length) continue
    const { error: e } = await db.from('commerce_orders').update({ payment_status: 'unpaid', updated_at: new Date().toISOString() }).in('id', free).eq('payment_status', 'pending')
    if (e) throw e
  }
}

/** The order is paid or closed: its other payment requests end, at the provider too where that is possible. */
export async function closeOpenPayments(db: DB, order: Pick<OrderRow, 'id' | 'user_id'>): Promise<void> {
  const { data, error } = await db.from('commerce_payments').update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .eq('order_id', order.id).eq('user_id', order.user_id).eq('status', 'pending').select('id, provider, provider_ref')
  if (error) throw error
  await releasePending(db, [order.id])
  await cancelLinks(db, order.user_id, data || [])
}

/** Switches off links at the provider. A customer who is paying right now is still counted by the webhook. */
export async function cancelLinks(db: DB, userId: string, payments: { id: string; provider: string; provider_ref: string | null }[]): Promise<void> {
  for (const p of payments) {
    if (!isPaymentProvider(p.provider) || !p.provider_ref || !ADAPTERS[p.provider].cancelLink) continue
    try {
      const account = await loadAccount(db, userId, p.provider)
      if (account) await ADAPTERS[p.provider].cancelLink!(p.provider_ref, account)
    } catch (e) { console.warn(`[commerce] ${p.provider} link not cancelled:`, (e as Error)?.message) }
  }
}

/** Payment methods the account can offer today (configured providers + enabled manual methods). */
export async function availableMethods(db: DB, userId: string) {
  const s = await getCommerceSettings(userId, db)
  const { data } = await db.from('commerce_payment_accounts').select('provider, is_active').eq('user_id', userId).eq('is_active', true)
  const providers = (data || []).map(r => r.provider).filter(isPaymentProvider)
  const manual = MANUAL_METHODS.filter(m => s.manual_methods[m]?.enabled)
  return { providers: providers.map(p => ({ provider: p, methods: PROVIDERS[p].methods, currencies: PROVIDERS[p].currencies, verified: PROVIDERS[p].verified })), manual }
}

/** What a payment of this order (or of one installment) asks for. Refuses when nothing is left to pay, whatever the installments say. */
async function amountToPay(db: DB, order: OrderRow, p: { amount?: number | null; installmentId?: string | null }): Promise<{ amount: number; installmentSeq: number | null }> {
  if (['cancelled', 'returned'].includes(order.status)) throw new CommerceError('order_closed', 'This order is closed')
  assertNotOnHold(order)
  const left = roundMoney(toNumber(order.total) - toNumber(order.amount_paid), order.currency)
  if (!(left > 0) || order.payment_status === 'refunded') throw new CommerceError('nothing_due', 'Nothing left to pay on this order')
  let amount = left
  let installmentSeq: number | null = null
  if (p.installmentId) {
    const { data: inst } = await db.from('commerce_installments').select('id, seq').eq('id', p.installmentId).eq('order_id', order.id).eq('user_id', order.user_id).maybeSingle()
    if (!inst) throw new CommerceError('installment_not_found', 'Installment not found', 404)
    const asked = (await settleInstallments(db, order)).get(inst.id)
    if (!asked) throw new CommerceError('installment_paid', 'This installment is already paid')
    amount = asked
    installmentSeq = inst.seq
  }
  if (p.amount !== null && p.amount !== undefined) amount = roundMoney(toNumber(p.amount), order.currency)
  if (!(amount > 0)) throw new CommerceError('nothing_due', 'Nothing left to pay on this order')
  return { amount, installmentSeq }
}

export interface CreatePaymentInput {
  userId: string
  orderId: string
  provider: PaymentProvider | 'manual'
  method?: PaymentMethod | null
  /** Amount to collect; default = what is still due (or the installment's amount). */
  amount?: number | null
  installmentId?: string | null
  actorId?: string | null
  /** Send the link / instructions to the customer on WhatsApp (default true). */
  send?: boolean
  ttlMinutes?: number
}

/**
 * Creates a payment for an order: a provider link (Stripe, Paymob, iyzico,
 * Moyasar, Tabby, Tamara), a Fawry reference, or manual-transfer instructions
 * (InstaPay, Vodafone Cash, bank, cash on delivery) — and sends it on WhatsApp.
 */
export async function createPayment(input: CreatePaymentInput) {
  const db = supabaseAdmin()
  const found = await getOrder(db, input.userId, input.orderId)
  if (!found) throw new CommerceError('not_found', 'Order not found', 404)
  const { order, items } = found
  const { amount, installmentSeq } = await amountToPay(db, order, input)

  const lang = normLang(order.language)
  const s = await getCommerceSettings(input.userId, db)
  const amountText = formatMoney(amount, order.currency, lang)
  const ttl = Math.max(30, Math.min(7 * 24 * 60, Math.floor(input.ttlMinutes || 24 * 60)))

  // ── Manual methods: instructions + reference, no provider ─────────────────
  if (input.provider === 'manual') {
    const method = input.method as ManualMethod
    if (!(MANUAL_METHODS as readonly string[]).includes(String(method))) throw new CommerceError('invalid_method', 'Choose a payment method')
    const cfg = s.manual_methods[method]
    if (!cfg?.enabled) throw new CommerceError('method_disabled', 'Turn this payment method on in Commerce settings first')
    const { data: pay, error } = await db.from('commerce_payments').insert({
      user_id: input.userId, order_id: order.id, installment_id: input.installmentId || null, provider: 'manual', method,
      amount, currency: order.currency, status: 'pending', reference_code: order.payment_reference, created_by: input.actorId || null,
    }).select('*').maybeSingle()
    if (error) throw error
    await db.from('commerce_orders').update({ payment_status: order.payment_status === 'unpaid' ? 'pending' : order.payment_status, payment_method: method, updated_at: new Date().toISOString() }).eq('id', order.id)
    const text = method === 'cash_on_delivery'
      ? renderText(cfg.instructions?.trim() || messageText('pay_cod', lang), { amount: amountText, number: order.number })
      : renderText(messageText('pay_manual', lang), { amount: amountText, number: order.number, instructions: cfg.instructions || '', reference: order.payment_reference || '' })
    const sent = input.send === false ? null : await sendText({ userId: input.userId, phone: String(order.customer_phone), text, instanceId: order.instance_id, contactId: order.contact_id, sentBy: input.actorId || undefined })
    await logEvent(db, order, 'payment', { to: 'pending', actorId: input.actorId, details: { method, amount, sent: sent?.ok ?? null, error: sent?.error || null } })
    return { payment: pay, url: null, referenceCode: order.payment_reference, sent }
  }

  // ── Providers ─────────────────────────────────────────────────────────────
  const provider = input.provider
  if (!isPaymentProvider(provider)) throw new CommerceError('invalid_provider', 'Unknown payment provider')
  const info = PROVIDERS[provider]
  if (info.currencies.length && !info.currencies.includes(order.currency)) {
    throw new CommerceError('currency_not_supported', `${provider} does not accept ${order.currency}`, 400, { currencies: info.currencies })
  }
  const account = await loadAccount(db, input.userId, provider)
  if (!account) throw new CommerceError('provider_not_configured', `Add your ${provider} keys in Commerce settings first`)
  const method = (input.method && info.methods.includes(input.method) ? input.method : info.methods[0]) as PaymentMethod

  const { data: pay, error } = await db.from('commerce_payments').insert({
    user_id: input.userId, order_id: order.id, installment_id: input.installmentId || null, provider, method,
    amount, currency: order.currency, status: 'pending', created_by: input.actorId || null,
  }).select('*').maybeSingle()
  if (error || !pay) throw error || new Error('payment insert failed')

  const base = appBaseUrl()
  const description = `${s.store_name ? s.store_name + ' — ' : ''}#${order.number}${installmentSeq ? ` (${installmentSeq})` : ''}`
  let link
  try {
    link = await ADAPTERS[provider].createLink({
      account, paymentId: pay.id, order: order as LinkOrder, items: items.map(i => ({ name: i.name, sku: i.sku, unit_price: toNumber(i.unit_price), quantity: i.quantity, product_id: i.product_id })),
      amount, currency: order.currency, method, description, ttlMinutes: ttl,
      urls: {
        // The page asks us what became of this payment: the address alone proves nothing.
        success: `${base}/pay/result?status=success&lang=${lang}&p=${pay.id}`,
        cancel: `${base}/pay/result?status=cancelled&lang=${lang}&p=${pay.id}`,
        webhook: webhookUrl(provider, account.webhook_token),
      },
    })
  } catch (e) {
    await db.from('commerce_payments').update({ status: 'failed', raw: { error: (e as Error)?.message }, updated_at: new Date().toISOString() }).eq('id', pay.id)
    const msg = e instanceof ProviderError ? e.message : 'The payment provider did not answer'
    await logEvent(db, order, 'payment', { to: 'failed', actorId: input.actorId, details: { provider, error: msg } })
    throw new CommerceError('provider_error', msg, 502, { provider })
  }

  const { data: saved } = await db.from('commerce_payments').update({
    provider_ref: link.providerRef, url: link.url || null, reference_code: link.referenceCode || null,
    expires_at: link.expiresAt || null, raw: link.raw || {}, updated_at: new Date().toISOString(),
  }).eq('id', pay.id).select('*').maybeSingle()
  await db.from('commerce_orders').update({ payment_status: order.payment_status === 'unpaid' ? 'pending' : order.payment_status, payment_method: method, updated_at: new Date().toISOString() }).eq('id', order.id)

  const text = link.referenceCode
    ? renderText(messageText('pay_fawry', lang), { amount: amountText, number: order.number, code: link.referenceCode })
    : renderText(messageText('pay_link', lang), { amount: amountText, number: order.number, link: link.url || '' })
  const sent = input.send === false ? null : await sendText({
    userId: input.userId, phone: String(order.customer_phone), text, instanceId: order.instance_id, contactId: order.contact_id, sentBy: input.actorId || undefined,
    template: s.status_notifications.payment_link?.meta_template ? { name: String(s.status_notifications.payment_link.meta_template), language: lang, params: [order.customer_name || '-', String(order.number), amountText, link.url || link.referenceCode || ''] } : null,
  })
  await logEvent(db, order, 'payment', { to: 'link', actorId: input.actorId, details: { provider, method, amount, url: link.url || null, reference: link.referenceCode || null, sent: sent?.ok ?? null, error: sent?.error || null } })
  return { payment: saved || pay, url: link.url || null, referenceCode: link.referenceCode || null, sent }
}

type LinkOrder = Parameters<ProviderAdapter['createLink']>[0]['order'] & OrderRow

/**
 * Handles a provider webhook / callback for the account that owns `token`.
 * Verifies it (adapter), records each event once (commerce_payment_events),
 * and marks payments paid / failed / expired.
 */
export async function handleWebhook(provider: string, token: string, input: WebhookInput) {
  if (!isPaymentProvider(provider) || !/^[a-f0-9]{16,64}$/i.test(token)) return { status: 404 as const }
  const db = supabaseAdmin()
  const { data: row } = await db.from('commerce_payment_accounts').select('*').eq('provider', provider).eq('webhook_token', token).maybeSingle()
  if (!row) return { status: 404 as const }
  const account = toAccount(row)
  const result = await ADAPTERS[provider].handleWebhook(input, account)
  if (result.unauthorized) return { status: 401 as const }
  await db.from('commerce_payment_accounts').update({ last_event_at: new Date().toISOString(), ...(row.verified_at ? {} : { verified_at: new Date().toISOString() }) }).eq('id', row.id)
  for (const ev of result.events) await applyEvent(db, account, ev)
  const paymentId = result.events[0]?.paymentId || null
  // The customer's browser is sent to the result page: in the language of the order.
  let lang: string | null = null
  if (result.redirect && paymentId) {
    const { data: pay } = await db.from('commerce_payments').select('order_id').eq('id', paymentId).eq('user_id', account.user_id).maybeSingle()
    const { data: order } = pay?.order_id ? await db.from('commerce_orders').select('language').eq('id', pay.order_id).maybeSingle() : { data: null }
    lang = order ? normLang(order.language) : null
  }
  return { status: 200 as const, redirect: result.redirect, paymentId, lang }
}

async function applyEvent(db: DB, account: ProviderAccount, ev: PaymentEvent) {
  const userId = account.user_id
  const key = `${account.provider}:${userId}:${ev.eventId}`.slice(0, 300)
  const { error: dupErr } = await db.from('commerce_payment_events').insert({ id: key, user_id: userId })
  if (dupErr) return // already processed (23505) or unavailable: never apply twice

  let q = db.from('commerce_payments').select('*').eq('user_id', userId).eq('provider', account.provider)
  if (ev.paymentId) q = q.eq('id', ev.paymentId)
  else if (ev.providerRef) q = q.eq('provider_ref', ev.providerRef)
  else return
  const { data: pay } = await q.maybeSingle()
  if (!pay) { console.warn(`[commerce] ${account.provider} event for an unknown payment`, ev.eventId); return }

  if (ev.status === 'paid') {
    const amount = settledAmount(toNumber(pay.amount), ev.amount)
    try {
      await recordPayment(userId, { orderId: pay.order_id, amount, provider: account.provider, method: ev.method || pay.method, paymentId: pay.id, installmentId: pay.installment_id, raw: ev.raw })
    } catch (e) {
      // Forget the event so the provider's retry processes it again.
      await db.from('commerce_payment_events').delete().eq('id', key)
      throw e
    }
    return
  }
  if (pay.status === 'pending') {
    await db.from('commerce_payments').update({ status: ev.status, raw: ev.raw || {}, updated_at: new Date().toISOString() }).eq('id', pay.id)
    const { data: order } = await db.from('commerce_orders').select('id, user_id').eq('id', pay.order_id).maybeSingle()
    if (order) await logEvent(db, order as OrderRow, 'payment', { to: ev.status, details: { provider: account.provider, payment_id: pay.id } })
    await releasePending(db, [pay.order_id])
  }
}

/** Methods the team can record money by. Customers are only offered the ones switched on in Commerce settings. */
export const RECEIVED_METHODS = ['cash', 'instapay', 'vodafone_cash', 'bank', 'cash_on_delivery'] as const

/**
 * Money the team already has (cash, a transfer that arrived): recorded at once.
 * `key` comes from the form, so sending it twice records it once.
 */
export async function recordReceivedPayment(userId: string, p: { orderId: string; method: string; amount?: number | null; installmentId?: string | null; key?: string | null; actorId: string }) {
  if (!(RECEIVED_METHODS as readonly string[]).includes(p.method)) throw new CommerceError('invalid_method', 'Choose a payment method')
  const db = supabaseAdmin()
  const found = await getOrder(db, userId, p.orderId)
  if (!found) throw new CommerceError('not_found', 'Order not found', 404)
  const providerRef = p.key ? `received:${p.key.slice(0, 80)}` : null
  if (providerRef) {
    const { data: done } = await db.from('commerce_payments').select('id').eq('user_id', userId).eq('provider', 'manual').eq('provider_ref', providerRef).maybeSingle()
    if (done) return { order: found.order, counted: false }
  }
  const { amount } = await amountToPay(db, found.order, p)
  return recordPayment(userId, { orderId: p.orderId, amount, provider: 'manual', method: p.method, installmentId: p.installmentId, actorId: p.actorId, providerRef })
}

/** Marks a manual payment (InstaPay receipt, cash …) as received. */
export async function confirmManualPayment(userId: string, paymentId: string, actorId: string) {
  const db = supabaseAdmin()
  const { data: pay } = await db.from('commerce_payments').select('*').eq('id', paymentId).eq('user_id', userId).maybeSingle()
  if (!pay) throw new CommerceError('not_found', 'Payment not found', 404)
  if (pay.status === 'paid') throw new CommerceError('already_paid', 'This payment is already recorded')
  return recordPayment(userId, { orderId: pay.order_id, amount: toNumber(pay.amount), provider: pay.provider, method: pay.method, paymentId: pay.id, installmentId: pay.installment_id, actorId })
}

export { ProviderError }
