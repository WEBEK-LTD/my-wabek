// "WABEK saved you" (#128) — live numbers from the account's own data for one
// calendar month (account time zone). Sources (reused, never re-implemented):
//   auto replies  messages tagged meta.source 'chatbot' / 'ai_assistant' (legacy type 'ai_reply'),
//                 the same reading as /api/ai/stats and /api/dashboard/stats
//   COD           crm_orders + codKpis / cost_per_failed_delivery (lib/crm-qw)
//   carts         abandoned_carts status 'recovered' (lib/growth/carts closeCartsForOrder)
//   receipts      crm_payment_receipts status 'auto_matched' (lib/crm-qw/receipts)
//   no-shows      appointments that got a reminder (lib/appointments/cron) and were
//                 attended or confirmed by the customer
// A missing source table (feature not migrated) = no data for that metric.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { monthStartInTz, validTimeZone } from '@/lib/tz-dates'
import { codKpis } from '@/lib/crm-qw/logic'
import { loadSettings as loadQwSettings } from '@/lib/crm-qw/server'
import {
  DEFAULT_AVG_HANDLE_MINUTES, buildSummary, clampAvgMinutes, hoursSaved, keptAfterReminder, monthKey, sanitizeHidden, sumByCurrency,
  type AutoRepliesMetric, type CartsMetric, type CodMetric, type NoShowsMetric, type ReceiptsMetric, type SavingsMetric, type SavingsSummary,
} from './core'

type DB = ReturnType<typeof supabaseAdmin>
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export interface SavingsSettings { avg_handle_minutes: number; hidden_metrics: SavingsMetric[] }

export async function loadSavingsSettings(db: DB, userId: string): Promise<SavingsSettings> {
  const { data, error } = await db.from('savings_widget_settings').select('avg_handle_minutes, hidden_metrics').eq('user_id', userId).maybeSingle()
  if (error && !isMissingDbObject(error)) throw error
  const r = (data || null) as Row | null
  return { avg_handle_minutes: r ? clampAvgMinutes(r.avg_handle_minutes) : DEFAULT_AVG_HANDLE_MINUTES, hidden_metrics: sanitizeHidden(r?.hidden_metrics) }
}

export async function saveSavingsSettings(db: DB, userId: string, s: SavingsSettings): Promise<void> {
  const { error } = await db.from('savings_widget_settings').upsert({
    user_id: userId, avg_handle_minutes: clampAvgMinutes(s.avg_handle_minutes), hidden_metrics: sanitizeHidden(s.hidden_metrics), updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' })
  if (error) throw error
}

/** Runs a source query; a missing table → null (no data), other errors throw. */
async function source<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn() } catch (e) {
    if (isMissingDbObject(e)) return null
    throw e
  }
}
const ok = <T extends { error: unknown; data?: unknown; count?: number | null }>(r: T): T => { if (r.error) throw r.error; return r }

async function selectAll(q: () => any, max = 20000): Promise<Row[]> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const out: Row[] = []
  for (let offset = 0; offset < max; offset += 1000) {
    const { data, error } = await q().range(offset, offset + 999)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}

export async function computeSavings(userId: string, back: number, now = new Date()): Promise<SavingsSummary & { settings: SavingsSettings }> {
  const db = supabaseAdmin()
  const { data: u } = await db.from('users').select('timezone').eq('id', userId).maybeSingle()
  const tzRaw = (u as Row | null)?.timezone
  const tz = validTimeZone(tzRaw) ? tzRaw : 'UTC'
  const from = monthStartInTz(now, tz, back).toISOString()
  const to = (back === 0 ? now : monthStartInTz(now, tz, back - 1)).toISOString()
  const settings = await loadSavingsSettings(db, userId)

  const outbound = () => db.from('messages').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).eq('direction', 'outbound').gte('created_at', from).lt('created_at', to)

  const [autoReplies, cod, carts, receipts, noShows] = await Promise.all([
    source<AutoRepliesMetric>(async () => {
      const [bot, ai] = await Promise.all([
        outbound().eq('meta->>source', 'chatbot').then(ok),
        outbound().or('type.eq.ai_reply,meta->>source.eq.ai_assistant').then(ok),
      ])
      const chatbot = bot.count || 0
      const aiN = ai.count || 0
      return { key: 'auto_replies', replies: chatbot + aiN, chatbot, ai: aiN, avg_minutes: settings.avg_handle_minutes, hours: hoursSaved(chatbot + aiN, settings.avg_handle_minutes) }
    }),
    source<CodMetric>(async () => {
      const orders = await selectAll(() => db.from('crm_orders').select('status, total, sent_at, currency')
        .eq('user_id', userId).gte('created_at', from).lt('created_at', to).not('sent_at', 'is', null))
      const qw = await loadQwSettings(db, userId)
      const k = codKpis(orders as { status: string; total: number | null; sent_at: string | null }[], qw.cod.cost_per_failed_delivery)
      return {
        key: 'cod', avoided: k.cancelled + k.noAnswer, cancelled: k.cancelled, no_answer: k.noAnswer,
        cost_per_failed: qw.cod.cost_per_failed_delivery, money_saved: k.moneySaved,
        currency: qw.cod.currency || String(orders.find(o => o.currency)?.currency || ''),
      }
    }),
    source<CartsMetric>(async () => {
      const rows = await selectAll(() => db.from('abandoned_carts').select('recovered_amount, currency')
        .eq('user_id', userId).eq('status', 'recovered').gte('recovered_at', from).lt('recovered_at', to))
      return { key: 'carts', recovered: rows.length, revenue: sumByCurrency(rows.map(r => ({ currency: r.currency, amount: r.recovered_amount }))) }
    }),
    source<ReceiptsMetric>(async () => {
      const rows = await selectAll(() => db.from('crm_payment_receipts').select('amount, currency')
        .eq('user_id', userId).eq('status', 'auto_matched').gte('created_at', from).lt('created_at', to))
      return { key: 'receipts', matched: rows.length, amount: sumByCurrency(rows.map(r => ({ currency: r.currency, amount: r.amount }))) }
    }),
    source<NoShowsMetric>(async () => {
      const rows = await selectAll(() => db.from('appointments').select('status, reminders_sent, customer_confirmed_at, price, currency')
        .eq('user_id', userId).gte('starts_at', from).lt('starts_at', to).lt('starts_at', now.toISOString()).neq('reminders_sent', '{}'))
      const kept = rows.filter(r => keptAfterReminder(r as { status: string; reminders_sent: unknown[]; customer_confirmed_at: string | null }))
      return { key: 'no_shows', kept: kept.length, reminded: rows.length, value: sumByCurrency(kept.map(r => ({ currency: r.currency, amount: r.price }))) }
    }),
  ])

  return { ...buildSummary(monthKey(now, back, tz), [autoReplies, cod, carts, receipts, noShows], settings.hidden_metrics), settings }
}

/** The last 6 month keys (newest first) in the account's time zone. */
export async function recentMonths(userId: string, now = new Date()): Promise<{ tz: string; months: string[] }> {
  const { data: u } = await supabaseAdmin().from('users').select('timezone').eq('id', userId).maybeSingle()
  const tzRaw = (u as Row | null)?.timezone
  const tz = validTimeZone(tzRaw) ? tzRaw : 'UTC'
  return { tz, months: [0, 1, 2, 3, 4, 5].map(b => monthKey(now, b, tz)) }
}
