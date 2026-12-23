// CRM insights computation (#90, #91): per-customer RFM / CLV / churn risk
// and the account's next-month revenue forecast. Server-only.
//
// Aggregates come from SQL functions (migrations 233, 452); the scoring is the
// pure code in ./core.ts. One run = one crm_insight_runs row; customer rows
// are upserted and the latest segment / risk copied onto contacts
// (insights_apply_contacts) so segments and the contacts list can use them.
import { supabaseAdmin } from '@/lib/supabase'
import { setLifecycle } from '@/lib/crm/server'
import { getCommerceSettings } from '@/lib/commerce/settings'
import { selectAll } from '@/lib/reports/server'
import {
  computeChurnRisk, computeClv, forecastRevenue, nextMonthStart, scoreRfm, DAY_MS,
  type ForecastDeal, type ForecastResult, type ForecastSubscription, type RfmSegment,
} from './core'
import { getIbPlan } from './plan'
import { loadInsightSettings } from './settings'

type DB = ReturnType<typeof supabaseAdmin>
const num = (v: unknown) => { const x = typeof v === 'number' ? v : parseFloat(String(v ?? '')); return Number.isFinite(x) ? x : 0 }
const ms = (v: unknown) => { const t = v ? Date.parse(String(v)) : NaN; return Number.isFinite(t) ? t : null }

export interface InsightRun {
  id: string
  created_at: string
  trigger: string
  customers: number
  currency: string | null
  forecast: ForecastResult | Record<string, never>
  segments: Partial<Record<RfmSegment, { count: number; revenue: number; clv: number }>>
  stats: {
    revenue_total?: number
    clv_predicted_total?: number
    churn?: { low: number; medium: number; high: number }
    revenue_at_risk?: number
    history?: Array<{ month: string; revenue: number; recurring: number; orders: number }>
    skipped_deals_currency?: number
  }
  marked_at_risk: number
}

/** Full months (YYYY-MM-01) before `now`, oldest first, starting at the first month with orders. */
function monthSeries(rows: Array<{ month: string; revenue: unknown; recurring_revenue: unknown; orders: unknown }>, now: Date, months = 6) {
  const keys: string[] = []
  for (let k = months; k >= 1; k--) keys.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1)).toISOString().slice(0, 10))
  const by = new Map(rows.map(r => [String(r.month).slice(0, 10), r]))
  const firstIdx = keys.findIndex(k => by.has(k))
  const used = firstIdx < 0 ? [] : keys.slice(firstIdx)
  return used.map(k => ({ month: k, revenue: num(by.get(k)?.revenue), recurring: num(by.get(k)?.recurring_revenue), orders: num(by.get(k)?.orders) }))
}

interface ContactStats {
  customers: { contact_id: string; orders_count: number; revenue: unknown; first_order_at: string; last_order_at: string; orders_90: number; orders_prev_90: number }[]
  messages: { contact_id: string; in_30: number; in_31_90: number; out_30: number; last_inbound_at: string | null }[]
  support: { contact_id: string; open_tickets: number; breached_tickets: number; survey_kind: string | null; survey_score: number | null }[]
}

async function rpc<T>(db: DB, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args)
  if (error) throw error
  return data as T
}

/** Open deals (stage probability unless the deal overrides it) in the base currency. */
async function forecastDeals(db: DB, ownerId: string, currency: string): Promise<{ deals: ForecastDeal[]; skipped: number }> {
  const deals: ForecastDeal[] = []
  let skipped = 0
  for (let page = 0; page < 10; page++) {
    const { data, error } = await db.from('crm_deals')
      .select('value, currency, probability, expected_close_date, stage:crm_stages(probability)')
      .eq('user_id', ownerId).eq('status', 'open').order('id').range(page * 1000, page * 1000 + 999)
    if (error) throw error
    for (const d of (data || []) as Array<Record<string, unknown>>) {
      if (String(d.currency || '').toUpperCase() !== currency) { skipped++; continue }
      const stage = (Array.isArray(d.stage) ? d.stage[0] : d.stage) as { probability?: number } | null
      deals.push({ value: num(d.value), probability: d.probability === null || d.probability === undefined ? num(stage?.probability) : num(d.probability), expectedClose: (d.expected_close_date as string) || null })
    }
    if (!data || data.length < 1000) break
  }
  return { deals, skipped }
}

/** Active commerce subscriptions with their per-run amount (Σ quantity × current product price). */
async function forecastSubscriptions(db: DB, ownerId: string): Promise<ForecastSubscription[]> {
  const subs = await selectAll<{ items: unknown; interval_unit: 'day' | 'week' | 'month'; interval_count: number; next_run_on: string }>(db.from('commerce_subscriptions')
    .select('items, interval_unit, interval_count, next_run_on').eq('user_id', ownerId).eq('status', 'active').order('id'), 10_000)
  const ids = Array.from(new Set(subs.flatMap(s => (Array.isArray(s.items) ? s.items : []).map((i: { product_id?: string }) => i?.product_id).filter(Boolean) as string[])))
  const prices = new Map<string, number>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data: ps } = await db.from('commerce_products').select('id, price').eq('user_id', ownerId).in('id', ids.slice(i, i + 200))
    for (const p of ps || []) prices.set(p.id as string, num(p.price))
  }
  return subs.map(s => ({
    amount: (Array.isArray(s.items) ? s.items : []).reduce((sum: number, it: { product_id?: string; quantity?: number }) => sum + num(it?.quantity) * (prices.get(String(it?.product_id)) || 0), 0),
    unit: s.interval_unit, count: s.interval_count, nextRunOn: s.next_run_on,
  }))
}

/**
 * Recompute everything for one account. Throws on database errors.
 * `trigger`: 'scheduled' (runner), 'manual' (dashboard), 'api'.
 */
export async function computeInsights(ownerId: string, trigger: 'scheduled' | 'manual' | 'api' = 'manual', now = new Date()): Promise<InsightRun> {
  const db = supabaseAdmin()
  const startedAt = new Date().toISOString()
  const [plan, settings, commerce] = await Promise.all([getIbPlan(ownerId), loadInsightSettings(ownerId), getCommerceSettings(ownerId, db).catch(() => null)])
  const currency = commerce?.base_currency || 'USD'

  // One value with every customer: read as rows it would end at 1000, and the rest would be cleared below.
  const [{ customers, messages, support }, monthly] = await Promise.all([
    rpc<ContactStats>(db, 'insights_contact_stats', { p_user: ownerId }),
    rpc<{ month: string; orders: number; revenue: unknown; recurring_revenue: unknown }[]>(db, 'insights_monthly_revenue', { p_user: ownerId, p_months: 6 }),
  ])
  const msgBy = new Map(messages.map(m => [m.contact_id, m]))
  const supBy = new Map(support.map(s => [s.contact_id, s]))
  const nowMs = now.getTime()

  const rfm = scoreRfm(customers.map(c => ({
    id: c.contact_id,
    recencyDays: Math.max(0, Math.floor((nowMs - (ms(c.last_order_at) ?? nowMs)) / DAY_MS)),
    orders: c.orders_count, revenue: num(c.revenue),
  })))

  const segments: InsightRun['segments'] = {}
  const churn = { low: 0, medium: 0, high: 0 }
  let revenueTotal = 0, clvTotal = 0, revenueAtRisk = 0
  const rows = customers.map(c => {
    const first = ms(c.first_order_at) ?? nowMs
    const last = ms(c.last_order_at) ?? nowMs
    const gap = c.orders_count >= 2 ? (last - first) / DAY_MS / (c.orders_count - 1) : null
    const m = msgBy.get(c.contact_id)
    const s = supBy.get(c.contact_id)
    const risk = computeChurnRisk({
      orders: c.orders_count, lastOrderAt: last, avgGapDays: gap, orders90: c.orders_90, ordersPrev90: c.orders_prev_90,
      inbound30: m?.in_30 || 0, inbound31to90: m?.in_31_90 || 0, lastInboundAt: m?.last_inbound_at ? ms(m.last_inbound_at) : null,
      openTickets: s?.open_tickets || 0, breachedTickets: s?.breached_tickets || 0,
      survey: s?.survey_kind && s.survey_score !== null && s.survey_score !== undefined ? { kind: s.survey_kind === 'nps' ? 'nps' : 'csat', score: s.survey_score } : null,
      now: nowMs,
    })
    const clv = computeClv({ orders: c.orders_count, revenue: num(c.revenue), firstOrderAt: first, lastOrderAt: last, churnRisk: risk.score, now: nowMs })
    const sc = rfm.get(c.contact_id)!
    const seg = segments[sc.segment] || (segments[sc.segment] = { count: 0, revenue: 0, clv: 0 })
    seg.count++; seg.revenue += num(c.revenue); seg.clv += clv.predicted12m
    churn[risk.level]++
    revenueTotal += num(c.revenue); clvTotal += clv.predicted12m
    if (risk.level === 'high') revenueAtRisk += clv.predicted12m
    return {
      user_id: ownerId, contact_id: c.contact_id, orders_count: c.orders_count, revenue: num(c.revenue),
      avg_order_value: clv.avgOrderValue, first_order_at: c.first_order_at, last_order_at: c.last_order_at,
      recency_days: Math.max(0, Math.floor((nowMs - last) / DAY_MS)), avg_gap_days: gap === null ? null : Math.round(gap * 100) / 100,
      r_score: sc.r, f_score: sc.f, m_score: sc.m, rfm_segment: sc.segment,
      clv_historical: clv.historical, clv_predicted: clv.predicted12m,
      churn_risk: risk.score, churn_level: risk.level, churn_drivers: risk.drivers, computed_at: startedAt,
    }
  })
  for (const k of Object.keys(segments) as RfmSegment[]) {
    segments[k]!.revenue = Math.round(segments[k]!.revenue * 100) / 100
    segments[k]!.clv = Math.round(segments[k]!.clv * 100) / 100
  }

  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from('crm_customer_insights').upsert(rows.slice(i, i + 500), { onConflict: 'contact_id' })
    if (error) throw error
  }
  // Customers without orders any more (orders cancelled / contact merged).
  await db.from('crm_customer_insights').delete().eq('user_id', ownerId).lt('computed_at', startedAt)
  const { error: applyErr } = await db.rpc('insights_apply_contacts', { p_user: ownerId })
  if (applyErr) throw applyErr

  // Forecast (#90).
  const history = monthSeries(monthly, now)
  const [{ deals, skipped }, subs] = await Promise.all([forecastDeals(db, ownerId, currency), forecastSubscriptions(db, ownerId)])
  const forecast = forecastRevenue({ monthlyRevenue: history.map(h => h.revenue), deals, subscriptions: subs, monthStart: nextMonthStart(now) })

  // Optional lifecycle update: high-risk customers → at_risk.
  let marked = 0
  if (settings.auto_at_risk && plan.features.allow_churn_forecast) {
    const ids = rows.filter(r => r.churn_risk >= settings.at_risk_threshold).map(r => r.contact_id)
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await db.from('contacts').select('id').eq('user_id', ownerId).in('id', ids.slice(i, i + 200)).in('lifecycle_stage', ['customer', 'repeat', 'vip'])
      if (error) throw error
      const part = (data || []).map(d => d.id as string)
      if (part.length) marked += await setLifecycle(db, ownerId, part, 'at_risk', null, 'auto')
    }
  }

  const run = {
    user_id: ownerId, trigger, customers: rows.length, currency, forecast, segments,
    stats: {
      revenue_total: Math.round(revenueTotal * 100) / 100, clv_predicted_total: Math.round(clvTotal * 100) / 100,
      churn, revenue_at_risk: Math.round(revenueAtRisk * 100) / 100, history, skipped_deals_currency: skipped,
    },
    marked_at_risk: marked,
  }
  const { data: saved, error: runErr } = await db.from('crm_insight_runs').insert(run).select('*').single()
  if (runErr) throw runErr
  // Keep the last 60 runs per account.
  const { data: old } = await db.from('crm_insight_runs').select('id').eq('user_id', ownerId).order('created_at', { ascending: false }).range(60, 200)
  if (old?.length) await db.from('crm_insight_runs').delete().in('id', old.map(o => o.id))
  return saved as InsightRun
}

export async function latestRun(ownerId: string): Promise<InsightRun | null> {
  const { data, error } = await supabaseAdmin().from('crm_insight_runs').select('*').eq('user_id', ownerId).order('created_at', { ascending: false }).limit(1)
  if (error) throw error
  return (data?.[0] as InsightRun) || null
}

/**
 * Runner: recompute accounts that used insights in the last 30 days and
 * whose latest run is older than 20 hours (plan still allowing it), within
 * the time budget. Returns how many accounts were computed.
 */
export async function runScheduledInsights(deadline: number, now = new Date()): Promise<{ accounts: number; failed: number }> {
  const db = supabaseAdmin()
  const since = new Date(now.getTime() - 30 * DAY_MS).toISOString()
  const stale = now.getTime() - 20 * 3600_000
  const { data, error } = await db.from('crm_insight_runs').select('user_id, created_at').gte('created_at', since).order('created_at', { ascending: false }).limit(5000)
  if (error) throw error
  const latest = new Map<string, number>()
  for (const r of data || []) if (!latest.has(r.user_id as string)) latest.set(r.user_id as string, Date.parse(r.created_at as string))
  let accounts = 0, failed = 0
  for (const [userId, at] of Array.from(latest.entries())) {
    if (Date.now() > deadline) break
    if (at > stale) continue
    try {
      const plan = await getIbPlan(userId)
      if (!plan.features.allow_churn_forecast && !plan.features.allow_rfm) continue
      await computeInsights(userId, 'scheduled', now)
      accounts++
    } catch (e) {
      failed++
      console.error('[insights] scheduled run failed:', userId, (e as Error)?.message)
    }
  }
  return { accounts, failed }
}
