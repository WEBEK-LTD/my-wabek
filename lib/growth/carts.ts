// Abandoned-cart reminders (roadmap #34) — database side.
import { supabaseAdmin } from '@/lib/supabase'
import { digits } from './core/loyalty-core'
import { cartReminderAfter, nextCartReminderAt } from './core/schedule'
import { firstName, renderTemplate } from './core/text'
import { isGrowthLang, textFor, type TextKey } from './messages'
import { findContact, sendGrowthMessage } from './send'
import { companyName, customerLang, loadSettings, type GrowthSettings } from './settings'
import { getGrowthPlan } from './plan'
import { failureReason, isFinalFailure } from '@/lib/message-logs/reasons'

const db = () => supabaseAdmin()

export type CartSource = 'woocommerce' | 'wix' | 'api'

export interface CartInput {
  source: CartSource
  external_id: string
  phone?: string | null
  name?: string | null
  email?: string | null
  language?: string | null
  currency?: string | null
  total?: number | string | null
  items?: Array<{ name?: unknown; qty?: unknown; price?: unknown }> | null
  cart_url?: string | null
  abandoned_at?: string | null
}

const cleanItems = (items: CartInput['items']) => (Array.isArray(items) ? items : []).slice(0, 50).map(i => ({
  name: String(i?.name ?? '').slice(0, 200),
  qty: Math.max(0, Number(i?.qty) || 1),
  price: Math.max(0, Number(i?.price) || 0),
})).filter(i => i.name)

function safeUrl(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null
  try { const u = new URL(v.trim()); return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString().slice(0, 1000) : null } catch { return null }
}

/**
 * Store (or update) an abandoned cart and schedule its first reminder.
 * A cart already recovered / converted is left alone.
 */
export async function upsertCart(userId: string, settings: GrowthSettings, input: CartInput, maxReminders: number): Promise<{ ok: boolean; id?: string; reason?: string }> {
  const externalId = String(input.external_id || '').slice(0, 200)
  if (!externalId) return { ok: false, reason: 'external_id_required' }
  const phone = digits(input.phone)
  const { data: prior } = await db().from('abandoned_carts').select('id, status, reminders_sent, reminder_step, next_reminder_at, phone, abandoned_at')
    .eq('user_id', userId).eq('source', input.source).eq('external_id', externalId).maybeSingle()
  if (prior && prior.status !== 'open') return { ok: true, id: prior.id, reason: 'closed' }

  const abandonedAt = prior?.abandoned_at || (input.abandoned_at && !Number.isNaN(Date.parse(input.abandoned_at)) ? new Date(input.abandoned_at).toISOString() : new Date().toISOString())
  // Also while reminders are off: cart_reminders_due() leaves the cart alone until they are on
  // again. A date that was put off stays, unless the shopper gave another number.
  const next = phone.length < 7 ? null
    : prior?.next_reminder_at && prior.phone === phone ? new Date(prior.next_reminder_at)
      : nextCartReminderAt(abandonedAt, prior?.reminder_step ?? prior?.reminders_sent ?? 0, settings.cart.steps, maxReminders)
  const lang = typeof input.language === 'string' ? input.language.slice(0, 2).toLowerCase() : null
  const row = {
    user_id: userId, source: input.source, external_id: externalId,
    phone: phone || null, name: input.name ? String(input.name).slice(0, 120) : null, email: input.email ? String(input.email).slice(0, 200) : null,
    language: lang && isGrowthLang(lang) ? lang : null,
    currency: input.currency ? String(input.currency).slice(0, 3).toUpperCase() : null,
    total: Math.max(0, Number(input.total) || 0), items: cleanItems(input.items), cart_url: safeUrl(input.cart_url),
    status: 'open', abandoned_at: abandonedAt, next_reminder_at: next ? next.toISOString() : null, updated_at: new Date().toISOString(),
  }
  const { data, error } = await db().from('abandoned_carts').upsert(row, { onConflict: 'user_id,source,external_id' }).select('id').single()
  if (error) { console.error('[growth/carts] upsert failed:', error.message); return { ok: false, reason: 'failed' } }
  return { ok: true, id: data.id }
}

/** The one place that ends a cart without an order: no more reminders. null = no such open cart. */
export async function endCart(userId: string, which: { id: string } | { source: CartSource; externalId: string }, status: 'expired' | 'opted_out' | 'failed', reason?: string): Promise<{ ok: boolean; id: string | null }> {
  let q = db().from('abandoned_carts').update({
    status, next_reminder_at: null, locked_until: null, updated_at: new Date().toISOString(), ...(reason && { last_error: reason.slice(0, 200) }),
  }).eq('user_id', userId).eq('status', 'open')
  q = 'id' in which ? q.eq('id', which.id) : q.eq('source', which.source).eq('external_id', which.externalId.slice(0, 200))
  const { data, error } = await q.select('id')
  if (error) console.error('[growth/carts] end failed:', error.message)
  return { ok: !error, id: (data?.[0]?.id as string | undefined) || null }
}

/**
 * The shop cancelled the cart: the shopper took back their consent or their number, or
 * emptied the cart. A cart WABEK never got is not an error.
 */
export const cancelCart = (userId: string, source: CartSource, externalId: string) => endCart(userId, { source, externalId }, 'opted_out')

/**
 * An order was placed: close all carts of the customer that are not given up yet. One of them
 * counts as "recovered" with the amount of the order when a reminder was sent before it: the
 * cart of this order, else the one reminded last. The others are "converted" (ordered).
 * Returns the number of recovered carts, 0 or 1.
 */
export async function closeCartsForOrder(p: { userId: string; phone?: string | null; source?: CartSource; externalId?: string | null; orderRef: string; amount: number; settings?: GrowthSettings }): Promise<number> {
  const phone = digits(p.phone)
  const now = new Date().toISOString()
  type Row = { id: string; reminders_sent: number; last_reminder_at: string | null; abandoned_at: string }
  // A cart whose reminders could not be delivered still belongs to the order.
  const carts = () => db().from('abandoned_carts').select('id, reminders_sent, last_reminder_at, abandoned_at').eq('user_id', p.userId).in('status', ['open', 'failed'])
  let own: Row | undefined
  if (p.source && p.externalId) {
    const { data } = await carts().eq('source', p.source).eq('external_id', String(p.externalId).slice(0, 200))
    own = data?.[0] as Row | undefined
  }
  const rows: Row[] = own ? [own] : []
  if (phone.length >= 7) {
    const settings = p.settings || await loadSettings(p.userId)
    const since = new Date(Date.now() - settings.cart.expire_days * 86_400_000).toISOString()
    const { data } = await carts().eq('phone', phone).gte('abandoned_at', since)
    for (const r of (data || []) as Row[]) if (r.id !== own?.id) rows.push(r)
  }
  const last = (r: Row) => r.last_reminder_at || r.abandoned_at
  const reminded = rows.filter(r => r.reminders_sent > 0).sort((a, b) => (last(a) < last(b) ? 1 : -1))
  const winner = reminded.find(r => r.id === own?.id) || reminded[0]
  let recovered = 0
  for (const r of rows) {
    const { data } = await db().from('abandoned_carts').update({
      status: r === winner ? 'recovered' : 'converted', next_reminder_at: null, locked_until: null, recovered_order_ref: p.orderRef.slice(0, 200),
      recovered_amount: r === (winner || rows[0]) ? p.amount : 0, recovered_at: now, updated_at: now,
    }).eq('id', r.id).in('status', ['open', 'failed']).select('id')
    if (r === winner && data?.length) recovered++
  }
  return recovered
}

const STEP_KEYS: TextKey[] = ['cart_1', 'cart_2', 'cart_3']
/** A reminder that could not be sent: again after this time, this often; then the next reminder has its turn. */
const RETRY_MS = 20 * 60_000
const MAX_TRIES = 6
/** The plan has no cart reminders at the moment: the cart is looked at again after this time. */
const PLAN_WAIT_MS = 6 * 3_600_000

type Cart = {
  id: string; user_id: string; phone: string | null; name: string | null; language: string | null; currency: string | null; total: number; items: unknown; cart_url: string | null
  reminders_sent: number; reminder_step: number | null; reminder_tries: number; abandoned_at: string; next_reminder_at: string | null
}
type Account = { settings: GrowthSettings; max: number; company: string }

/** Send the due reminders (runner), the accounts in turns. Each cart is claimed with a short lock so two runs never double-send. */
export async function processDueCarts(limit = 50, budgetMs = 10_000): Promise<{ sent: number; failed: number; expired: number }> {
  const until = Date.now() + budgetMs
  const old = await db().rpc('cart_reminders_expire')
  if (old.error) console.error('[growth/carts] expire failed:', old.error.message)
  const out = { sent: 0, failed: 0, expired: Number(old.data) || 0 }
  const { data: due, error } = await db().rpc('cart_reminders_due', { p_limit: limit })
  if (error) throw error
  const accounts = new Map<string, Account | null>()
  for (const cart of (due || []) as Cart[]) {
    if (Date.now() > until) break
    const now = new Date()
    const { data: claimed } = await db().from('abandoned_carts').update({ locked_until: new Date(now.getTime() + 5 * 60_000).toISOString() })
      .eq('id', cart.id).eq('status', 'open').eq('next_reminder_at', cart.next_reminder_at).or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`).select('id').maybeSingle()
    if (!claimed) continue
    const put = (patch: Record<string, unknown>) => db().from('abandoned_carts').update({ locked_until: null, updated_at: new Date().toISOString(), ...patch }).eq('id', cart.id).eq('status', 'open')
    let account = accounts.get(cart.user_id)
    if (account === undefined) {
      try {
        const [settings, plan] = await Promise.all([loadSettings(cart.user_id), getGrowthPlan(cart.user_id)])
        const most = plan.limits.max_cart_reminders
        account = { settings, max: plan.features.allow_cart_recovery ? (most < 0 ? 3 : Math.min(3, most)) : 0, company: await companyName(cart.user_id, settings) }
      } catch (e) {
        console.error('[growth/carts] account not readable:', (e as Error)?.message)
        account = null
      }
      accounts.set(cart.user_id, account)
    }
    if (!account) continue // the lock ends in five minutes, then again
    const { settings, max, company } = account
    if (!max) { await put({ next_reminder_at: new Date(now.getTime() + PLAN_WAIT_MS).toISOString() }); continue }
    const step = cart.reminder_step ?? cart.reminders_sent ?? 0
    const stepCfg = settings.cart.steps[step]
    if (!stepCfg || step >= max || !cart.phone) { await put({ next_reminder_at: null }); continue }

    const contact = await findContact(cart.user_id, cart.phone)
    const lang = customerLang(settings, contact?.variables, cart.language)
    const items = (Array.isArray(cart.items) ? cart.items : []).slice(0, 6).map((i: { name: string; qty: number }) => `• ${i.qty} × ${i.name}`).join('\n')
    const total = Number(cart.total) ? `${Number(cart.total).toFixed(2)}${cart.currency ? ` ${cart.currency}` : ''}` : ''
    const text = renderTemplate(textFor(STEP_KEYS[Math.min(step, 2)], lang, stepCfg.message), {
      name: firstName(cart.name || contact?.name), company, items, total, link: cart.cart_url || '',
    })
    const r = await sendGrowthMessage({ userId: cart.user_id, phone: cart.phone, text, settings, contactId: contact?.id, kind: 'cart_reminder' })
    const next = cartReminderAfter(cart.abandoned_at, step, settings.cart.steps, max)?.toISOString() || null
    if (r.ok) {
      const at = new Date().toISOString()
      await put({ reminders_sent: (cart.reminders_sent || 0) + 1, reminder_step: step + 1, reminder_tries: 0, next_reminder_at: next, last_reminder_at: at, last_error: null })
      out.sent++
      continue
    }
    out.failed++
    const error = r.code && r.code !== 'send_failed' ? r.code : r.errorCode || r.error
    const why = failureReason(error, r.error), shown = String(error || 'failed').slice(0, 200)
    if (why === 'opted_out' || why === 'blocked_contact' || why === 'marketing_opt_out') await endCart(cart.user_id, { id: cart.id }, 'opted_out', shown)
    else if (why === 'not_on_whatsapp' || why === 'invalid_recipient') await endCart(cart.user_id, { id: cart.id }, 'failed', shown)
    else if (!isFinalFailure(error) && (cart.reminder_tries || 0) + 1 < MAX_TRIES) {
      await put({ reminder_tries: (cart.reminder_tries || 0) + 1, next_reminder_at: new Date(Date.now() + RETRY_MS).toISOString(), last_error: shown })
    } else if (next || cart.reminders_sent) {
      // This one is given up; the next may get through (the customer wrote, the template is approved).
      await put({ reminder_step: step + 1, reminder_tries: 0, next_reminder_at: next, last_error: shown })
    } else await endCart(cart.user_id, { id: cart.id }, 'failed', shown)
  }
  return out
}
