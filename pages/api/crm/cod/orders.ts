import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { codKpis } from '@/lib/crm-qw/logic'
import { createOrder, parseOrderInput } from '@/lib/crm-qw/cod'
import { dateRange } from '@/lib/crm-qw/reports'
import { actorOf, dbError, loadSettings, monthStartIso, qwPlan, requireQwAccess, upgradeError } from '@/lib/crm-qw/server'
import { applyCodAccess, codSelect, recordAccess } from '@/lib/governance/scope'

// GET  /api/crm/cod/orders?from&to&status&q&page → orders, KPIs, daily outcomes, plan usage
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
      if (typeof input === 'string') return res.status(400).json({ error: input, code: 'invalid_order' })
      const r = await createOrder(user.userId, input, { type: 'user', id: actorOf(user).actorId }, access)
      if (!r.ok) return r.code === 'not_migrated' ? dbError(res, { code: '42P01' }, 'create order') : res.status(r.code === 'db_error' ? 500 : 400).json({ error: r.error, code: r.code })
      return res.status(201).json({ order: r.order })
    }
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })

    const { from, to } = dateRange(req.query)
    const fromIso = `${from}T00:00:00.000Z`
    const toIso = new Date(Date.parse(`${to}T00:00:00.000Z`) + 86400000).toISOString()
    const status = String(req.query.status || '')
    const q = String(req.query.q || '').trim().slice(0, 60)
    const page = Math.max(0, parseInt(String(req.query.page || '0'), 10) || 0)

    let list = applyCodAccess(db.from('crm_orders').select(codSelect('*', access), { count: 'exact' }).eq('user_id', user.userId).gte('created_at', fromIso).lt('created_at', toIso), access)
    if (status === 'attention') list = list.in('status', ['failed', 'flagged', 'no_answer'])
    else if (status === 'waiting') list = list.in('status', ['pending', 'awaiting_reply', 'reschedule_requested'])
    else if (STATUSES.includes(status)) list = list.eq('status', status)
    if (q) {
      const safe = q.replace(/[,()%*]/g, ' ').trim()
      if (safe) list = list.or(`order_number.ilike.%${safe}%,customer_name.ilike.%${safe}%,phone.ilike.%${safe.replace(/\D/g, '') || safe}%`)
    }
    const { data: orders, count, error } = await list.order('created_at', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1)
    if (error) throw error

    // KPIs over the whole period (light columns, capped)
    const { data, error: kErr } = await applyCodAccess(db.from('crm_orders').select(codSelect('status, total, sent_at, created_at, currency, payment_status', access))
      .eq('user_id', user.userId).gte('created_at', fromIso).lt('created_at', toIso), access).limit(20000)
    if (kErr) throw kErr
    const all = data as any[] | null // eslint-disable-line @typescript-eslint/no-explicit-any
    const settings = await loadSettings(db, user.userId)
    const kpis = codKpis(all || [], settings.cod.cost_per_failed_delivery)
    const days = new Map<string, { confirmed: number; cancelled: number; waiting: number }>()
    for (let d = Date.parse(fromIso); d < Date.parse(toIso); d += 86400000) days.set(new Date(d).toISOString().slice(0, 10), { confirmed: 0, cancelled: 0, waiting: 0 })
    for (const o of all || []) {
      const d = days.get(String(o.created_at).slice(0, 10))
      if (!d) continue
      if (o.status === 'confirmed' || o.status === 'rescheduled') d.confirmed++
      else if (o.status === 'cancelled' || o.status === 'no_answer') d.cancelled++
      else d.waiting++
    }
    const plan = await qwPlan(user.userId)
    const { count: used } = await db.from('crm_orders').select('id', { count: 'exact', head: true }).eq('user_id', user.userId).not('sent_at', 'is', null).gte('sent_at', monthStartIso())
    const currency = settings.cod.currency || (all || []).find(o => o.currency)?.currency || ''
    return res.status(200).json({
      orders: orders || [], total: count || 0, page, pageSize: PAGE, from, to,
      kpis, currency, daily: Array.from(days.entries()).map(([date, v]) => ({ date, ...v })),
      enabled: settings.cod.enabled, paid: (all || []).filter(o => o.payment_status === 'paid').length,
      plan: { allowed: plan.features.allow_cod_confirm, limit: plan.limits.max_cod_orders_month, used: used || 0 },
    })
  } catch (e) {
    return dbError(res, e, 'cod orders')
  }
}
