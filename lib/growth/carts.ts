// Abandoned-cart reminders (roadmap #34) — database side.
import { supabaseAdmin } from '@/lib/supabase'
import { digits } from './core/loyalty-core'
import { nextCartReminderAt } from './core/schedule'
import { firstName, renderTemplate } from './core/text'
import { isGrowthLang, textFor, type TextKey } from './messages'
import { sendGrowthMessage } from './send'
import { companyName, customerLang, type GrowthSettings } from './settings'
import { getGrowthPlan } from './plan'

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
  const { data: prior } = await db().from('abandoned_carts').select('id, status, reminders_sent, abandoned_at')
    .eq('user_id', userId).eq('source', input.source).eq('external_id', externalId).maybeSingle()
  if (prior && prior.status !== 'open') return { ok: true, id: prior.id, reason: 'closed' }

  const abandonedAt = prior?.abandoned_at || (input.abandoned_at && !Number.isNaN(Date.parse(input.abandoned_at)) ? new Date(input.abandoned_at).toISOString() : new Date().toISOString())
  const sent = prior?.reminders_sent || 0
  const enabled = settings.cart.enabled && settings.cart.sources[input.source] !== false
  const next = enabled && phone.length >= 7 ? nextCartReminderAt(abandonedAt, sent, settings.cart.steps, maxReminders) : null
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

/**
 * The shop cancelled the cart: the shopper took back their consent or their number, or
 * emptied the cart. No more reminders. A cart WABEK never got is not an error.
 */
export async function cancelCart(userId: string, source: CartSource, externalId: string): Promise<{ ok: boolean; id: string | null }> {
  const { data, error } = await db().from('abandoned_carts').update({ status: 'opted_out', next_reminder_at: null, updated_at: new Date().toISOString() })
    .eq('user_id', userId).eq('source', source).eq('external_id', externalId.slice(0, 200)).eq('status', 'open').select('id')
  if (error) console.error('[growth/carts] cancel failed:', error.message)
  return { ok: !error, id: (data?.[0]?.id as string | undefined) || null }
}

/**
 * An order was placed: close the customer's open carts. A cart that got at
 * least one reminder counts as "recovered" (with the order amount); one that
 * got none is just "converted" (it would not count as recovered revenue).
 */
export async function closeCartsForOrder(p: { userId: string; phone?: string | null; source?: CartSource; externalId?: string | null; orderRef: string; amount: number }): Promise<number> {
  const phone = digits(p.phone)
  const now = new Date().toISOString()
  const rows: Array<{ id: string; reminders_sent: number }> = []
  if (p.source && p.externalId) {
    const { data } = await db().from('abandoned_carts').select('id, reminders_sent').eq('user_id', p.userId).eq('source', p.source).eq('external_id', String(p.externalId)).eq('status', 'open')
    rows.push(...(data || []))
  }
  if (phone.length >= 7) {
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
    const { data } = await db().from('abandoned_carts').select('id, reminders_sent').eq('user_id', p.userId).eq('phone', phone).eq('status', 'open').gte('abandoned_at', since)
    for (const r of data || []) if (!rows.some(x => x.id === r.id)) rows.push(r)
  }
  let recovered = 0
  for (const r of rows) {
    const wasReminded = (r.reminders_sent || 0) > 0
    await db().from('abandoned_carts').update({
      status: wasReminded ? 'recovered' : 'converted', next_reminder_at: null, recovered_order_ref: p.orderRef.slice(0, 200),
      recovered_amount: p.amount, recovered_at: now, updated_at: now,
    }).eq('id', r.id).eq('status', 'open')
    if (wasReminded) recovered++
  }
  return recovered
}

const STEP_KEYS: TextKey[] = ['cart_1', 'cart_2', 'cart_3']

/** Send the due reminders (runner). Each cart is claimed with a short lock so two runs never double-send. */
export async function processDueCarts(limit = 50): Promise<{ sent: number; failed: number; expired: number }> {
  const now = new Date()
  const out = { sent: 0, failed: 0, expired: 0 }
  const { data: due } = await db().from('abandoned_carts').select('*')
    .eq('status', 'open').lte('next_reminder_at', now.toISOString()).order('next_reminder_at', { ascending: true }).limit(limit)
  const settingsCache = new Map<string, { settings: GrowthSettings; max: number; allowed: boolean } | null>()
  const { loadSettings } = await import('./settings')
  for (const cart of due || []) {
    const lock = new Date(now.getTime() + 5 * 60_000).toISOString()
    const { data: claimed } = await db().from('abandoned_carts').update({ locked_until: lock })
      .eq('id', cart.id).eq('status', 'open').or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`).select('id').maybeSingle()
    if (!claimed) continue
    let ctx = settingsCache.get(cart.user_id)
    if (ctx === undefined) {
      try {
        const [settings, plan] = await Promise.all([loadSettings(cart.user_id), getGrowthPlan(cart.user_id)])
        ctx = { settings, max: Math.max(0, Math.min(3, plan.limits.max_cart_reminders < 0 ? 3 : plan.limits.max_cart_reminders)), allowed: plan.features.allow_cart_recovery }
      } catch { ctx = null }
      settingsCache.set(cart.user_id, ctx)
    }
    if (!ctx || !ctx.allowed || !ctx.settings.cart.enabled) {
      await db().from('abandoned_carts').update({ next_reminder_at: null, locked_until: null }).eq('id', cart.id)
      continue
    }
    const { settings } = ctx
    // Too old: stop.
    if (now.getTime() - new Date(cart.abandoned_at).getTime() > settings.cart.expire_days * 86_400_000) {
      await db().from('abandoned_carts').update({ status: 'expired', next_reminder_at: null, locked_until: null }).eq('id', cart.id)
      out.expired++
      continue
    }
    const step = cart.reminders_sent || 0
    const stepCfg = settings.cart.steps[step]
    if (!stepCfg || step >= ctx.max) {
      await db().from('abandoned_carts').update({ next_reminder_at: null, locked_until: null }).eq('id', cart.id)
      continue
    }
    const lang = customerLang(settings, null, cart.language)
    const company = await companyName(cart.user_id, settings)
    const items = (Array.isArray(cart.items) ? cart.items : []).slice(0, 6).map((i: { name: string; qty: number }) => `• ${i.qty} × ${i.name}`).join('\n')
    const total = cart.total ? `${Number(cart.total).toFixed(2)}${cart.currency ? ` ${cart.currency}` : ''}` : ''
    const text = renderTemplate(textFor(STEP_KEYS[Math.min(step, 2)], lang, stepCfg.message), {
      name: firstName(cart.name), company, items, total, link: cart.cart_url || '',
    })
    const r = await sendGrowthMessage({ userId: cart.user_id, phone: cart.phone, text, settings, kind: 'cart_reminder' })
    const sentNow = r.ok ? step + 1 : step
    const next = r.ok ? nextCartReminderAt(cart.abandoned_at, sentNow, settings.cart.steps, ctx.max) : null
    const update: Record<string, unknown> = {
      reminders_sent: sentNow, next_reminder_at: next ? next.toISOString() : null, locked_until: null, updated_at: new Date().toISOString(),
      ...(r.ok ? { last_reminder_at: new Date().toISOString(), last_error: null } : { last_error: (r.code || r.error || 'failed').slice(0, 200) }),
    }
    if (!r.ok && (r.code === 'opted_out' || r.code === 'blocked')) update.status = 'opted_out'
    else if (!r.ok) update.status = 'failed'
    await db().from('abandoned_carts').update(update).eq('id', cart.id)
    if (r.ok) out.sent++; else out.failed++
  }
  return out
}
