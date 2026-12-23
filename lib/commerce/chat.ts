// Inbound WhatsApp messages that commerce reacts to. Called by the Cloud API
// webhook and the WhatsApp Web events endpoint after the message is stored.
//
//   order     (Cloud API cart sent from a catalog / product message) → an order
//             with the cart's items; the customer is asked for their location
//   location  (shared location)  → delivery address + zone fee of the order
//             waiting for one
//   text / button reply:
//     NOTIFY <code> · PRICE <code>  → back-in-stock / price-drop alert
//     PAUSE · RESUME                → pause / resume the customer's recurring order
//
// Returns true when commerce answered (the bots then stay quiet). Never throws.
import { supabaseAdmin } from '@/lib/supabase'
import { getCommerceAccess } from './access'
import { createOrder, setOrderAddress, sendOrderSummary, type OrderRow } from './orders'
import { findProductByCode, inStock } from './catalog'
import { sendText } from './messaging'
import { parseChatCommand } from './reference'
import { approvalHold, AWAITS_NOTHING, detectLang, messageText, normLang, renderText } from './status'
import { formatMoney, toNumber } from './money'
import { getCommerceSettings } from './settings'
import { reminderOpen, resumeDate } from './schedule'
import { accountTz } from '@/lib/reports/server'
import { localDay } from '@/lib/reports/core/dates'
import type { CommerceLang } from './constants'

export interface InboundCommerceMessage {
  userId: string
  instanceId: string
  from: string
  contactId: string | null
  contactName?: string | null
  type: string
  text?: string | null
  location?: { latitude?: number; longitude?: number; name?: string; address?: string } | null
  order?: { catalog_id?: string; text?: string; product_items?: { product_retailer_id?: string; quantity?: number | string; item_price?: number | string; currency?: string }[] } | null
  /** Interactive button / list reply id, or a quick-reply button payload. */
  replyId?: string | null
}

const RELEVANT_TYPES = new Set(['order', 'location'])

/** Cheap pre-check (no DB): could this message be for commerce at all? */
export function mightBeCommerce(m: Pick<InboundCommerceMessage, 'type' | 'text' | 'replyId' | 'location' | 'order'>): boolean {
  if (RELEVANT_TYPES.has(m.type) || m.location || m.order) return true
  return !!(parseChatCommand(m.replyId) || parseChatCommand(m.text))
}

export async function handleCommerceInbound(m: InboundCommerceMessage): Promise<boolean> {
  try {
    if (!mightBeCommerce(m) || m.from.includes('@')) return false // a hidden number ("…@lid") cannot be keyed by phone
    const access = await getCommerceAccess(m.userId)
    if (!access.commerce) return false
    if (m.order?.product_items?.length) return await onCart(m)
    if (m.location && Number.isFinite(Number(m.location.latitude)) && Number.isFinite(Number(m.location.longitude))) return await onLocation(m)
    const cmd = parseChatCommand(m.replyId) || parseChatCommand(m.text)
    if (cmd) return await onCommand(m, cmd)
    return false
  } catch (e) {
    console.error('[commerce] inbound handling failed:', (e as Error)?.message)
    return false
  }
}

async function onCart(m: InboundCommerceMessage): Promise<boolean> {
  const db = supabaseAdmin()
  const s = await getCommerceSettings(m.userId, db)
  const items = (m.order?.product_items || []).slice(0, 100)
  const codes = items.map(i => String(i.product_retailer_id || '')).filter(Boolean)
  const lookup = codes.length ? codes : ['-']
  const [{ data: byRetailer }, { data: bySku }] = await Promise.all([
    db.from('commerce_products').select('id, meta_retailer_id, sku').eq('user_id', m.userId).in('meta_retailer_id', lookup),
    db.from('commerce_products').select('id, meta_retailer_id, sku').eq('user_id', m.userId).in('sku', lookup),
  ])
  const products = [...(byRetailer || []), ...(bySku || [])]
  const byCode = new Map<string, string>()
  for (const p of products || []) {
    if (p.meta_retailer_id) byCode.set(String(p.meta_retailer_id), String(p.id))
    if (p.sku && !byCode.has(String(p.sku))) byCode.set(String(p.sku), String(p.id))
  }
  const currency = String(items[0]?.currency || s.base_currency).toUpperCase()
  const lang = normLang(detectLang(m.order?.text || m.contactName || '', s.default_language))
  try {
    const { order } = await createOrder({
      userId: m.userId, instanceId: m.instanceId, contactId: m.contactId, customerName: m.contactName || null, customerPhone: m.from,
      language: lang, currency, source: 'chat', awaitAddress: true, priceListsAllowed: true, notes: m.order?.text || null,
      items: items.map(i => {
        const pid = byCode.get(String(i.product_retailer_id || ''))
        return pid
          ? { product_id: pid, quantity: toNumber(i.quantity, 1) }
          : { name: String(i.product_retailer_id || 'Item'), unit_price: toNumber(i.item_price), quantity: toNumber(i.quantity, 1) }
      }),
    })
    await sendOrderSummary(m.userId, order.id)
    await sendText({ userId: m.userId, phone: m.from, instanceId: m.instanceId, contactId: m.contactId, text: renderText(messageText('ask_location', lang), { number: order.number }) })
  } catch (e) {
    // e.g. out of stock: a person follows up from the inbox (the cart message is in the chat).
    console.warn('[commerce] chat order not created:', (e as Error)?.message)
    return false
  }
  return true
}

async function onLocation(m: InboundCommerceMessage): Promise<boolean> {
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 7 * 86400000).toISOString()
  const phone = m.from.replace(/\D/g, '')
  const { data: waiting } = await db.from('commerce_orders').select('*').eq('user_id', m.userId).eq('customer_phone', phone)
    .eq('awaiting', 'address').not('status', 'in', `(${AWAITS_NOTHING.join(',')})`).gte('created_at', since).order('created_at', { ascending: false }).limit(1)
  const order = waiting?.[0] as OrderRow | undefined
  if (!order) return false
  const lang = normLang(order.language)
  const loc = m.location!
  const r = await setOrderAddress(m.userId, order.id, {
    lat: Number(loc.latitude), lng: Number(loc.longitude), text: [loc.name, loc.address].filter(Boolean).join(', ') || null,
  })
  if (approvalHold(r.order)) return true // the total is not decided yet
  const text = r.outside
    ? messageText('address_out_of_zone', lang)
    : renderText(messageText(r.rateMissing ? 'address_saved_no_fee' : 'address_saved', lang), {
      zone: r.zoneName ? ` (${r.zoneName})` : '',
      fee: formatMoney(toNumber(r.order.delivery_fee), r.order.currency, lang),
      total: formatMoney(toNumber(r.order.total), r.order.currency, lang),
    })
  await sendText({ userId: m.userId, phone: m.from, instanceId: m.instanceId, contactId: m.contactId, text })
  return true
}

async function onCommand(m: InboundCommerceMessage, cmd: NonNullable<ReturnType<typeof parseChatCommand>>): Promise<boolean> {
  const db = supabaseAdmin()
  const s = await getCommerceSettings(m.userId, db)
  const lang = detectLang(m.text, s.default_language)
  const phone = m.from.replace(/\D/g, '')
  const reply = (text: string) => sendText({ userId: m.userId, phone, instanceId: m.instanceId, contactId: m.contactId, text })

  if (cmd.kind === 'notify_stock' || cmd.kind === 'notify_price') {
    const product = await findProductByCode(db, m.userId, cmd.code)
    if (!product) { await reply(renderText(messageText('unknown_product', lang), { code: cmd.code })); return true }
    const kind = cmd.kind === 'notify_stock' ? 'back_in_stock' : 'price_drop'
    if (kind === 'back_in_stock' && inStock(product)) {
      await reply(renderText(messageText('back_in_stock', lang), { product: product.name, price: formatMoney(toNumber(product.price), product.currency, lang) }))
      return true
    }
    const { error } = await db.from('commerce_stock_alerts').insert({
      user_id: m.userId, product_id: product.id, contact_id: m.contactId, phone, kind, language: lang,
      price_at_signup: kind === 'price_drop' ? toNumber(product.price) : null,
    })
    if (error && error.code !== '23505') throw error
    await reply(renderText(messageText(kind === 'back_in_stock' ? 'alert_saved_stock' : 'alert_saved_price', lang), { product: product.name }))
    return true
  }

  // false: not about a recurring order, let the bots answer
  return switchSubscription(m, cmd.kind === 'pause_subscription' ? 'paused' : 'active', { lang })
}

/**
 * "إيقاف" or "إلغاء" as the answer to the reminder of a recurring order: pauses
 * it. Called before the opt-out words (lib/wa-inbound/open-questions).
 */
export async function pauseRemindedSubscription(m: Pick<InboundCommerceMessage, 'userId' | 'instanceId' | 'from' | 'contactId'>): Promise<boolean> {
  return (await getCommerceAccess(m.userId)).commerce && await switchSubscription(m, 'paused', { lang: 'ar', onlyReminded: true })
}

/** Pauses or resumes a recurring order of the customer and says so. Returns false when there is none. */
async function switchSubscription(
  m: Pick<InboundCommerceMessage, 'userId' | 'instanceId' | 'from' | 'contactId'>, to: 'paused' | 'active', o: { lang: CommerceLang; onlyReminded?: boolean },
): Promise<boolean> {
  const db = supabaseAdmin()
  const phone = m.from.replace(/\D/g, '')
  const { data: subs } = await db.from('commerce_subscriptions').select('*').eq('user_id', m.userId).eq('customer_phone', phone)
    .eq('status', to === 'paused' ? 'active' : 'paused').order('next_run_on').limit(50)
  const today = localDay(Date.now(), await accountTz(db, m.userId))
  // The one the customer was just reminded of, else the next delivery.
  const sub = (to === 'paused' && subs?.find(s => reminderOpen(s, today))) || (o.onlyReminded ? null : subs?.[0])
  if (!sub) return false
  const next = to === 'active' ? resumeDate(sub.next_run_on, today) : sub.next_run_on
  const { error } = await db.from('commerce_subscriptions').update({ status: to, next_run_on: next, updated_at: new Date().toISOString() }).eq('id', sub.id)
  if (error) throw error
  const text = renderText(messageText(to === 'paused' ? 'subscription_paused' : 'subscription_resumed', normLang(sub.language || o.lang)), { date: next })
  await sendText({ userId: m.userId, phone, instanceId: m.instanceId, contactId: m.contactId, text })
  return true
}
