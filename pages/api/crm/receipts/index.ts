import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { processReceipt } from '@/lib/crm-qw/receipts'
import { visionProvider } from '@/lib/crm-qw/vision'
import { actorOf, audit, dbError, loadSettings, monthStartIso, qwPlan, requireQwAccess, upgradeError } from '@/lib/crm-qw/server'
import { applyCodAccess, applyContactAccess, codSelect, innerContact, recordAccess, recordVisible } from '@/lib/governance/scope'

// GET  /api/crm/receipts?status=review|auto|done|all&page → receipts + counts + plan usage
// POST /api/crm/receipts { action: 'process', id } → read a queued / failed receipt now
const PAGE = 20
const FILTERS: Record<string, string[]> = {
  review: ['needs_review', 'unreadable', 'failed'],
  queue: ['queued', 'processing'],
  auto: ['auto_matched'],
  done: ['approved', 'rejected'],
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireQwAccess(req, res, 'orders')
  if (!user) return
  const db = supabaseAdmin()
  try {
    const access = await recordAccess(user)
    if (req.method === 'POST') {
      const plan = await qwPlan(user.userId)
      if (!plan.features.allow_receipt_ai) return res.status(403).json(upgradeError('allow_receipt_ai'))
      const id = String(req.body?.id || '')
      if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid id' })
      const { data: r } = await db.from('crm_payment_receipts').select('*').eq('id', id).eq('user_id', user.userId).maybeSingle()
      if (!r || !(await recordVisible(access, 'contact', r.contact_id))) return res.status(404).json({ error: 'Receipt not found' })
      if (!['queued', 'failed', 'unreadable', 'needs_review'].includes(r.status)) return res.status(409).json({ error: 'Already decided', code: 'already_decided' })
      const fresh = await db.from('crm_payment_receipts').update({ status: 'queued', attempts: 0 }).eq('id', id).select('*').maybeSingle()
      await audit(db, { userId: user.userId, entity: 'receipt', entityId: id, action: 'manual_read', ...actorOf(user) })
      const out = await processReceipt(db, fresh.data || r)
      return res.status(200).json({ receipt: out || r })
    }
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })

    const status = String(req.query.status || 'review')
    const page = Math.max(0, parseInt(String(req.query.page || '0'), 10) || 0)
    const list = (select: string, head = false) => applyContactAccess(db.from('crm_payment_receipts').select(innerContact(select, access), { count: 'exact', head }).eq('user_id', user.userId), access)
    let q = list('*')
    if (FILTERS[status]) q = q.in('status', FILTERS[status])
    const { data: rows, count, error } = await q.order('created_at', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1)
    if (error) throw error
    const data = rows as any[] | null // eslint-disable-line @typescript-eslint/no-explicit-any

    // Orders / contacts shown in the list
    const orderIds = Array.from(new Set((data || []).map(r => r.matched_order_id).filter(Boolean)))
    const contactIds = Array.from(new Set((data || []).map(r => r.contact_id).filter(Boolean)))
    const [{ data: orders }, { data: contacts }] = await Promise.all([
      orderIds.length ? applyCodAccess(db.from('crm_orders').select(codSelect('id, order_number, total, currency, customer_name, payment_status', access)).in('id', orderIds), access) : Promise.resolve({ data: [] }),
      contactIds.length ? db.from('contacts').select('id, name, phone').in('id', contactIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    ])
    const counts: Record<string, number> = {}
    await Promise.all(Object.entries(FILTERS).map(async ([k, statuses]) => {
      const { count: c } = await list('id', true).in('status', statuses)
      counts[k] = c || 0
    }))
    const plan = await qwPlan(user.userId)
    const { count: used } = await db.from('crm_payment_receipts').select('id', { count: 'exact', head: true }).eq('user_id', user.userId).gt('attempts', 0).gte('created_at', monthStartIso())
    const settings = await loadSettings(db, user.userId)
    return res.status(200).json({
      receipts: data || [], total: count || 0, page, pageSize: PAGE, counts,
      orders: orders || [], contacts: contacts || [],
      enabled: settings.receipts.enabled, aiReady: !!(await visionProvider()),
      plan: { allowed: plan.features.allow_receipt_ai, limit: plan.limits.max_receipt_scans_month, used: used || 0 },
    })
  } catch (e) {
    return dbError(res, e, 'receipts')
  }
}
