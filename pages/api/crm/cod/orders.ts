import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { codKpis, type KpiOrder } from '@/lib/crm-qw/logic'
import { createOrder, parseOrderInput } from '@/lib/crm-qw/cod'
import { accountRange } from '@/lib/crm-qw/reports'
import { actorOf, dbError, loadSettings, monthStartIso, qwPlan, requireQwAccess, upgradeError } from '@/lib/crm-qw/server'
import { selectAll } from '@/lib/reports/server'
import { bucketsFor, localDay } from '@/lib/reports/core/dates'
import { isCurrencyCode } from '@/lib/currencies'
import { applyCodAccess, codSelect, recordAccess } from '@/lib/governance/scope'

// GET  /api/crm/cod/orders?days | from&to&status&q&page → orders, KPIs, daily outcomes, plan usage (q looks through all orders, not only the period)
// POST /api/crm/cod/orders  → manual order (same fields as POST /api/v1/orders)
const STATUSES = ['pending', 'awaiting_reply', 'reschedule_requested', 'confirmed', 'rescheduled', 'cancelled', 'no_answer', 'flagged', 'failed', 'not_required']
const PAGE = 25

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireQwAccess(req, res, 'orders')
  if (!user) return
  const db = supabaseAdmin()
  try {
    const access = await recordAccess(user)
    if (req.method === 'POST') {
      const plan = await qwPlan(user.userId)
      if (!plan.features.allow_cod_confirm) return res.status(403).json(upgradeError('allow_cod_confirm'))
      const input = parseOrderInput(req.body || {}, 'manual')
      if (typeof input !== 'string' && input.currency && !isCurrencyCode(input.currency)) return res.status(400).json({ error: 'Enter a currency code, for example EGP or USD', code: 'invalid_currency' })
      if (typeof input === 'string') return res.status(400).json({ error: input, code: 'invalid_order' })
      const r = await createOrder(user.userId, input, { type: 'user', id: actorOf(user).actorId }, access)
      if (!r.ok) return r.code === 'not_migrated' ? dbError(res, { code: '42P01' }, 'create order') : res.status(r.code === 'db_error' ? 500 : 400).json({ error: r.error, code: r.code })
      return res.status(201).json({ order: r.order })
    }
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })

    const range = await accountRange(db, user.userId, req.query)
    const { from, to, fromIso, toIso } = range
    const status = String(req.query.status || '')
    const q = String(req.query.q || '').trim().slice(0, 60)
    const page = Math.max(0, parseInt(String(req.query.page || '0'), 10) || 0)

    let list = applyCodAccess(db.from('crm_orders').select(codSelect('*', access), { count: 'exact' }).eq('user_id', user.userId), access)
    if (!q) list = list.gte('created_at', fromIso).lt('created_at', toIso)
    if (status === 'attention') list = list.in('status', ['failed', 'flagged', 'no_answer'])
    else if (status === 'waiting') list = list.in('status', ['pending', 'awaiting_reply', 'reschedule_requested'])
    else if (status === 'confirmed') list = list.in('status', ['confirmed', 'rescheduled'])
    else if (STATUSES.includes(status)) list = list.eq('status', status)
    if (q) {
      const safe = q.replace(/[,()%*]/g, ' ').trim()
      if (safe) list = list.or(`order_number.ilike.%${safe}%,customer_name.ilike.%${safe}%,phone.ilike.%${safe.replace(/\D/g, '') || safe}%`)
    }
    const { data: orders, count, error } = await list.order('created_at', { ascending: false }).order('id').range(page * PAGE, page * PAGE + PAGE - 1)
    if (error) throw error

    // KPIs over the whole period (light columns)
    const all = await selectAll(applyCodAccess(db.from('crm_orders').select(codSelect('status, total, sent_at, created_at, currency, payment_status', access))
      .eq('user_id', user.userId).gte('created_at', fromIso).lt('created_at', toIso), access).order('created_at', { ascending: false }).order('id'))
    const settings = await loadSettings(db, user.userId)
    const currency = settings.cod.currency || all.find(o => o.currency)?.currency || ''
    const kpis = codKpis(all as KpiOrder[], settings.cod.cost_per_failed_delivery, currency)
    const days = new Map<string, { confirmed: number; cancelled: number; waiting: number }>()
    for (const d of bucketsFor(range, 'day')) days.set(d, { confirmed: 0, cancelled: 0, waiting: 0 })
    for (const o of all) {
      const d = days.get(localDay(o.created_at, range.tz))
      if (!d) continue
      if (o.status === 'confirmed' || o.status === 'rescheduled') d.confirmed++
      else if (o.status === 'cancelled' || o.status === 'no_answer') d.cancelled++
      else d.waiting++
    }
    const plan = await qwPlan(user.userId)
    const { count: used } = await db.from('crm_orders').select('id', { count: 'exact', head: true }).eq('user_id', user.userId).not('sent_at', 'is', null).gte('sent_at', monthStartIso())
    return res.status(200).json({
      orders: orders || [], total: count || 0, page, pageSize: PAGE, from, to,
      kpis, currency, daily: Array.from(days.entries()).map(([date, v]) => ({ date, ...v })),
      enabled: settings.cod.enabled, paid: all.filter(o => o.payment_status === 'paid').length,
      plan: { allowed: plan.features.allow_cod_confirm, limit: plan.limits.max_cod_orders_month, used: used || 0 },
    })
  } catch (e) {
    return dbError(res, e, 'cod orders')
  }
}
