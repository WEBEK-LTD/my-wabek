// Hourly commerce jobs (netlify/functions/commerce-runner.mts → /api/commerce/cron):
//   1. installment reminders (before the due date, then overdue every N days)   #68
//   2. recurring orders: reminder before each cycle, then the order itself       #81
//   3. payment links past their expiry → expired
// Each job is bounded per run; rows are claimed with compare-and-set updates so
// overlapping runs never send twice. Reminders and orders wait for the shop's day time.
import { supabaseAdmin } from '@/lib/supabase'
import { getCommerceAccess } from './access'
import { getCommerceSettings, type CommerceSettings } from './settings'
import { accountTz } from '@/lib/reports/server'
import { localDay, zonedParts } from '@/lib/reports/core/dates'
import { installmentReminder, subscriptionAction, nextCycle, isoDay } from './schedule'
import { approvalHold, messageText, normLang, renderText, statusNotifyEnabled } from './status'
import { formatMoney } from './money'
import { sendText, notifyAccount } from './messaging'
import { CommerceError, createOrder, sendOrderSummary, settleInstallments, logEvent, type OrderRow } from './orders'
import { createPayment, releasePending } from './payments'
import type { IntervalUnit } from './constants'
import { isFinalFailure } from '@/lib/message-logs/reasons'

const PAGE = 500
/** Less than the 26 s the endpoint has; what is left waits for the next hour. */
const RUN_MS = 20_000
/** Customers get reminders and order summaries between 9:00 and 21:00 where the shop is. */
const DAY_START = 9
const DAY_END = 21

export async function runCommerceCron(now = new Date()) {
  const out = { installments: 0, subscriptions_reminded: 0, subscriptions_ordered: 0, payments_expired: 0, errors: 0 }
  const settingsCache = new Map<string, CommerceSettings>()
  const accessCache = new Map<string, boolean>()
  const db = supabaseAdmin()
  const stopAt = Date.now() + RUN_MS
  const clocks = new Map<string, { day: string; open: boolean; last: boolean; tz: string }>()
  const clock = async (userId: string) => {
    if (!clocks.has(userId)) {
      const tz = await accountTz(db, userId)
      const { day, hour } = zonedParts(now, tz)
      clocks.set(userId, { day, open: hour >= DAY_START && hour < DAY_END, last: hour === DAY_END - 1, tz })
    }
    return clocks.get(userId)!
  }
  const allowed = async (userId: string) => {
    if (!accessCache.has(userId)) accessCache.set(userId, (await getCommerceAccess(userId)).commerce)
    return accessCache.get(userId)!
  }
  const settings = async (userId: string) => {
    if (!settingsCache.has(userId)) settingsCache.set(userId, await getCommerceSettings(userId, db))
    return settingsCache.get(userId)!
  }

  // ── 1. Installments ────────────────────────────────────────────────────────
  const horizon = isoDay(new Date(now.getTime() + 31 * 86400000))
  for await (const inst of rows(id => db.from('commerce_installments').select('*').eq('status', 'due').lt('reminder_count', 7).lte('due_date', horizon).gt('id', id), stopAt)) {
    try {
      if (!(await allowed(inst.user_id))) continue
      const { day: today, open, last, tz } = await clock(inst.user_id)
      if (!open) continue
      const s = await settings(inst.user_id)
      const last_reminder_at = inst.last_reminder_at ? localDay(inst.last_reminder_at, tz) : null
      const kind = installmentReminder({ ...inst, last_reminder_at }, today, s.installment_reminder_days, s.overdue_reminder_every_days)
      if (!kind) continue
      const tplCfg = s.status_notifications[kind === 'due' ? 'installment_due' : 'installment_overdue']
      if (!statusNotifyEnabled(tplCfg)) continue
      const { data: order } = await db.from('commerce_orders').select('*').eq('id', inst.order_id).maybeSingle()
      if (!order || approvalHold(order)) continue
      // An order paid in full or closed by any way owes nothing here, whatever the installment says.
      const asked = (await settleInstallments(db, order as OrderRow)).get(inst.id)
      if (!asked) continue
      // Claim: only the run that bumps the counter sends.
      const { data: claimed } = await db.from('commerce_installments')
        .update({ last_reminder_at: now.toISOString(), reminder_count: (inst.reminder_count || 0) + 1, updated_at: now.toISOString() })
        .eq('id', inst.id).eq('status', 'due').eq('reminder_count', inst.reminder_count || 0).select('id').maybeSingle()
      if (!claimed) continue
      const lang = normLang(order.language)
      const amount = formatMoney(asked, inst.currency, lang)
      // Overdue: attach a fresh payment link when the account has a card provider.
      let link = ''
      if (kind === 'overdue') link = await openLink(db, inst.id, asked, now)
      if (kind === 'overdue' && !link) {
        const { data: provs } = await db.from('commerce_payment_accounts').select('provider').eq('user_id', inst.user_id).eq('is_active', true)
        const provider = (provs || []).map(p => p.provider).find(p => ['stripe', 'paymob', 'iyzico', 'moyasar'].includes(p))
        if (provider) {
          try { link = (await createPayment({ userId: inst.user_id, orderId: order.id, provider, installmentId: inst.id, send: false })).url || '' } catch { link = '' }
        }
      }
      const text = renderText(messageText(kind === 'due' ? 'installment_due' : 'installment_overdue', lang), {
        seq: inst.seq, number: order.number, amount, date: inst.due_date, link,
      })
      const r = await sendText({
        userId: inst.user_id, phone: order.customer_phone, text, instanceId: order.instance_id, contactId: order.contact_id,
        template: tplCfg?.meta_template ? { name: String(tplCfg.meta_template), language: lang, params: [order.customer_name || '-', String(order.number), amount, inst.due_date] } : null,
      })
      // The number is offline for a moment: the next hour tries again, an overdue notice until the end of the day.
      if (!r.ok && !isFinalFailure(r.error) && (kind === 'due' || !last)) {
        await db.from('commerce_installments').update({ last_reminder_at: inst.last_reminder_at || null, reminder_count: inst.reminder_count || 0 })
          .eq('id', inst.id).eq('reminder_count', (inst.reminder_count || 0) + 1)
        continue
      }
      await logEvent(db, order as OrderRow, 'notification', { to: `installment_${kind}`, details: { seq: inst.seq, ok: r.ok, error: r.error || null } })
      out.installments++
    } catch (e) { out.errors++; console.error('[commerce cron] installment', inst.id, (e as Error)?.message) }
  }

  // ── 2. Recurring orders ────────────────────────────────────────────────────
  const soon = isoDay(new Date(now.getTime() + 31 * 86400000))
  for await (const sub of rows(id => db.from('commerce_subscriptions').select('*').eq('status', 'active').lte('next_run_on', soon).gt('id', id), stopAt)) {
    try {
      if (!(await allowed(sub.user_id))) continue
      const { day: today, open } = await clock(sub.user_id)
      const action = open ? subscriptionAction(sub, today) : null
      if (!action) continue
      const s = await settings(sub.user_id)
      const lang = normLang(sub.language)
      const items = Array.isArray(sub.items) ? sub.items as { product_id: string; quantity: number }[] : []
      if (action === 'remind') {
        const tplCfg = s.status_notifications.subscription_reminder
        if (!statusNotifyEnabled(tplCfg)) continue
        const { data: claimed } = await db.from('commerce_subscriptions').update({ last_reminded_for: sub.next_run_on, updated_at: now.toISOString() })
          .eq('id', sub.id).eq('next_run_on', sub.next_run_on).or(`last_reminded_for.is.null,last_reminded_for.neq.${sub.next_run_on}`).select('id').maybeSingle()
        if (!claimed) continue
        const names = await productNames(items.map(i => i.product_id))
        const text = renderText(messageText('subscription_reminder', lang), {
          name: sub.customer_name || '', store: s.store_name || '', date: sub.next_run_on,
          items: items.map(i => `${i.quantity} × ${names.get(i.product_id) || '—'}`).join(', '),
        })
        const r = await sendText({ userId: sub.user_id, phone: sub.customer_phone, text, contactId: sub.contact_id,
          template: tplCfg?.meta_template ? { name: String(tplCfg.meta_template), language: lang, params: [sub.customer_name || '-', s.store_name || '-', sub.next_run_on] } : null })
        if (!r.ok && !isFinalFailure(r.error)) {
          await db.from('commerce_subscriptions').update({ last_reminded_for: sub.last_reminded_for || null })
            .eq('id', sub.id).eq('last_reminded_for', sub.next_run_on)
          continue
        }
        out.subscriptions_reminded++
        continue
      }
      // Run: move the schedule first (claim), then create the order.
      const next = nextCycle(sub.next_run_on, sub.interval_unit as IntervalUnit, sub.interval_count, today)
      const { data: claimed } = await db.from('commerce_subscriptions').update({ next_run_on: next, cycles_done: (sub.cycles_done || 0) + 1, updated_at: now.toISOString() })
        .eq('id', sub.id).eq('next_run_on', sub.next_run_on).select('id').maybeSingle()
      if (!claimed || !sub.auto_create_order || !items.length) continue
      // Products that cannot be delivered today are left out; the shop is told which.
      const missing: string[] = []
      let left = items
      let order: OrderRow | null = null
      while (left.length && !order) {
        try {
          order = (await createOrder({
            userId: sub.user_id, contactId: sub.contact_id, customerName: sub.customer_name, customerPhone: sub.customer_phone,
            language: lang, items: left.map(i => ({ product_id: i.product_id, quantity: i.quantity })), address: sub.address || null,
            notes: sub.notes, source: 'subscription', subscriptionId: sub.id, priceListsAllowed: true,
          })).order
        } catch (e) {
          const gone = e instanceof CommerceError ? String(e.extra.product_id || '') : ''
          if (!gone || !left.some(i => i.product_id === gone)) {
            console.warn('[commerce cron] recurring order not created', sub.id, (e as Error)?.message)
            break
          }
          missing.push(String((e as CommerceError).extra.name || '') || '—')
          left = left.filter(i => i.product_id !== gone)
        }
      }
      if (!order || missing.length) {
        const customer = sub.customer_name || sub.customer_phone
        const code = order ? 'commerce_recurring_partial' : missing.length ? 'commerce_recurring_missing' : 'commerce_recurring_failed'
        await notifyAccount(sub.user_id, {
          code, type: 'warning', title: order ? 'Recurring order is incomplete' : 'Recurring order was not created',
          body: `${customer}: ${missing.join(', ') || sub.next_run_on}`,
          link: order ? `/dashboard/commerce/orders/${order.id}` : '/dashboard/commerce/subscriptions', orderId: order?.id,
          params: { customer, products: missing.join(', '), date: sub.next_run_on, number: order?.number ?? '' },
        })
      }
      if (!order) {
        out.errors++
        // No delivery took place.
        await db.from('commerce_subscriptions').update({ cycles_done: sub.cycles_done || 0 }).eq('id', sub.id).eq('next_run_on', next)
        continue
      }
      await db.from('commerce_subscriptions').update({ last_order_id: order.id }).eq('id', sub.id)
      out.subscriptions_ordered++
      await sendOrderSummary(sub.user_id, order.id)
    } catch (e) { out.errors++; console.error('[commerce cron] subscription', sub.id, (e as Error)?.message) }
  }

  // ── 3. Expired payment links ───────────────────────────────────────────────
  const { data: expired } = await db.from('commerce_payments').update({ status: 'expired', updated_at: now.toISOString() })
    .eq('status', 'pending').not('expires_at', 'is', null).lt('expires_at', now.toISOString()).select('id, order_id')
  out.payments_expired = (expired || []).length
  if (expired?.length) await releasePending(db, expired.map(p => p.order_id))

  return out
}

/** The payment link of an earlier reminder, while it still works for the same amount. */
async function openLink(db: ReturnType<typeof supabaseAdmin>, installmentId: string, amount: number, now: Date): Promise<string> {
  const { data } = await db.from('commerce_payments').select('url, amount, expires_at').eq('installment_id', installmentId).eq('status', 'pending')
    .not('url', 'is', null).order('created_at', { ascending: false }).limit(5)
  const open = (data || []).find(p => Number(p.amount) === amount && p.expires_at && Date.parse(p.expires_at) > now.getTime() + 6 * 3600_000)
  return open?.url || ''
}

/** Every row of a query, by id, until the time is up. */
async function* rows(query: (afterId: string) => any, stopAt: number): AsyncGenerator<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  for (let after = '00000000-0000-0000-0000-000000000000'; ;) {
    const { data, error } = await query(after).order('id').limit(PAGE)
    if (error) throw error
    for (const row of data || []) {
      if (Date.now() > stopAt) return
      yield row
    }
    if (!data || data.length < PAGE) return
    after = data[data.length - 1].id
  }
}

async function productNames(ids: string[]): Promise<Map<string, string>> {
  const clean = ids.filter(id => /^[0-9a-f-]{36}$/i.test(String(id)))
  if (!clean.length) return new Map()
  const { data } = await supabaseAdmin().from('commerce_products').select('id, name').in('id', clean)
  return new Map((data || []).map(p => [String(p.id), String(p.name)]))
}
