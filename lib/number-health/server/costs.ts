// Messaging cost: rate table, actual cost per message from status webhooks,
// monthly budget (server only).
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { monthStartInTz, dayKeyInTz } from '@/lib/tz-dates'
import { SEED_RATES, rateBook, costFromStatus, priceFor, budgetCheck, normCategory, type Rate, type RateBook, type StatusPricing, type PricingCategory } from '../pricing'
import { marketOfPhone } from '../countries'
import { hasFeature } from './access'
import { loadSettings } from './settings'
import { raiseAlert } from './alerts'

type Db = ReturnType<typeof supabaseAdmin>

let bookCache: { book: RateBook; rates: Rate[]; exp: number } | null = null

/** The admin's rate table (falls back to the seed before migration 130). Cached 5 minutes. */
export async function loadRates(force = false): Promise<{ book: RateBook; rates: Rate[]; fromDb: boolean }> {
  if (!force && bookCache && bookCache.exp > Date.now()) return { book: bookCache.book, rates: bookCache.rates, fromDb: true }
  const { data, error } = await supabaseAdmin().from('messaging_rates').select('market, category, price, currency, verify').limit(1000)
  if (error || !data?.length) {
    if (error && isMissingDbObject(error)) warnMissingOnce('messaging_rates (migration 130)', error)
    return { book: rateBook(SEED_RATES), rates: SEED_RATES, fromDb: false }
  }
  const rates = data.map(r => ({ market: r.market, category: r.category, price: Number(r.price), currency: r.currency, verify: r.verify })) as Rate[]
  bookCache = { book: rateBook(rates), rates, exp: Date.now() + 5 * 60_000 }
  return { book: bookCache.book, rates, fromDb: true }
}
export function forgetRates() { bookCache = null }

export async function ownerTz(db: Db, userId: string): Promise<string> {
  const { data } = await db.from('users').select('timezone').eq('id', userId).maybeSingle()
  return (data as { timezone?: string | null } | null)?.timezone || 'UTC'
}

/** Spend since the start of the owner's calendar month. */
export async function monthSpent(db: Db, userId: string): Promise<number> {
  const since = monthStartInTz(new Date(), await ownerTz(db, userId)).toISOString()
  const { data, error } = await db.rpc('nh_cost_total', { p_owner: userId, p_since: since })
  if (error) {
    if (isMissingDbObject(error)) return 0
    throw new Error(error.message)
  }
  return Number(data) || 0
}

interface StatusLike { phoneNumberId?: string; messageId?: string; recipient?: string; status?: string; pricing?: StatusPricing | null }

/**
 * Record the cost of each message whose status webhook carries a `pricing`
 * object (sent / delivered). One row per message (unique on wa_message_id).
 */
export async function recordStatusCosts(statuses: StatusLike[]): Promise<number> {
  const withPricing = statuses.filter(s => s.pricing && s.messageId && s.phoneNumberId)
  if (!withPricing.length) return 0
  const db = supabaseAdmin()
  const { book } = await loadRates()
  const instCache = new Map<string, Array<{ id: string; user_id: string }>>()
  let recorded = 0
  for (const s of withPricing) {
    let insts = instCache.get(s.phoneNumberId!)
    if (!insts) {
      const { data } = await db.from('whatsapp_instances').select('id, user_id').eq('phone_number_id', s.phoneNumberId!).limit(10)
      insts = (data || []) as Array<{ id: string; user_id: string }>
      instCache.set(s.phoneNumberId!, insts)
    }
    if (!insts.length || new Set(insts.map(i => i.user_id)).size !== 1) continue
    const userId = insts[0].user_id
    const { data: msg } = await db.from('messages').select('id, instance_id, campaign_id, contact_id')
      .eq('wa_message_id', s.messageId!).in('instance_id', insts.map(i => i.id)).limit(1)
    const m = msg?.[0]
    const c = costFromStatus(book, s.recipient, s.pricing)
    const { error } = await db.from('message_costs').upsert({
      user_id: userId, instance_id: m?.instance_id || insts[0].id, message_id: m?.id || null, wa_message_id: s.messageId,
      campaign_id: m?.campaign_id || null, contact_id: m?.contact_id || null,
      market: c.market, category: c.category, pricing_model: s.pricing?.pricing_model || null, pricing_type: s.pricing?.type || null,
      billable: c.billable, amount: c.amount, currency: 'USD',
    }, { onConflict: 'user_id,wa_message_id', ignoreDuplicates: true })
    if (error) {
      if (isMissingDbObject(error)) { warnMissingOnce('message_costs (migration 130)', error); return recorded }
      console.error('[messaging-cost] record failed:', error.message)
      continue
    }
    recorded++
  }
  return recorded
}

// ── Budget ───────────────────────────────────────────────────────────────────

const budgetCache = new Map<string, { budget: number | null; block: boolean; spent: number; exp: number }>()

/**
 * Whether a template send to `phone` must be blocked by the owner's monthly
 * budget (Pro+, budget set, "block when reached" on). Fails open on errors:
 * a broken cost lookup must not stop every send.
 */
export async function budgetBlocks(userId: string, phone: string, category: PricingCategory = 'marketing'): Promise<boolean> {
  try {
    let c = budgetCache.get(userId)
    if (!c || c.exp < Date.now()) {
      const s = await loadSettings(userId)
      const on = s.monthly_budget !== null && s.budget_block && (await hasFeature(userId, 'allow_messaging_cost'))
      c = { budget: on ? s.monthly_budget : null, block: on, spent: on ? await monthSpent(supabaseAdmin(), userId) : 0, exp: Date.now() + 60_000 }
      budgetCache.set(userId, c)
      if (budgetCache.size > 5000) budgetCache.clear()
    }
    if (!c.block || c.budget === null) return false
    const { book } = await loadRates()
    const price = priceFor(book, marketOfPhone(phone), normCategory(category))
    const r = budgetCheck(c.budget, c.spent, price)
    if (!r.capped) c.spent += price // count sends between refreshes
    return r.capped
  } catch (e) {
    console.error('[messaging-cost] budget check failed — allowing:', (e as Error)?.message)
    return false
  }
}
export function forgetBudget(userId: string) { budgetCache.delete(userId) }

/** Hourly: budget_near / budget_reached alerts for accounts with a budget. */
export async function runBudgetAlerts(limit = 300): Promise<number> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('send_quality_settings').select('user_id, monthly_budget, budget_alert_pct, budget_currency').not('monthly_budget', 'is', null).limit(limit)
  if (error) return 0
  let n = 0
  for (const row of data || []) {
    const budget = Number(row.monthly_budget)
    if (!(budget > 0) || !(await hasFeature(row.user_id, 'allow_messaging_cost'))) continue
    const spent = await monthSpent(db, row.user_id)
    const r = budgetCheck(budget, spent)
    const fmt = (v: number) => `${v.toFixed(2)} ${row.budget_currency || 'USD'}`
    const same = { month: dayKeyInTz(new Date(), await ownerTz(db, row.user_id)).slice(0, 7), budget }
    if (spent >= budget) { if (await raiseAlert({ userId: row.user_id, kind: 'budget_reached', vars: { spent: fmt(spent), budget: fmt(budget) }, same })) n++ }
    else if ((r.pct || 0) >= (row.budget_alert_pct || 80)) { if (await raiseAlert({ userId: row.user_id, kind: 'budget_near', vars: { pct: r.pct || 0, spent: fmt(spent), budget: fmt(budget) }, same })) n++ }
  }
  return n
}
