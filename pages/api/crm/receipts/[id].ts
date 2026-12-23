import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { payableOrder, reviewReceipt, samePayment } from '@/lib/crm-qw/receipts'
import { commerceOrdersById, openCommerceOrders } from '@/lib/commerce/receipts-hook'
import { actorOf, dbError, requireQwAccess } from '@/lib/crm-qw/server'
import { isMissingDbObject } from '@/lib/db-compat'
import { applyCodAccess, codOrderVisible, codSelect, recordAccess, recordVisible } from '@/lib/governance/scope'

// GET  /api/crm/receipts/:id → receipt, candidate orders, open orders of the customer, other receipts of the same payment, audit trail
// POST /api/crm/receipts/:id { action: 'approve' | 'reject', order_id?, note?, notify?, correct? }
//      order_id: a cash-on-delivery order or an order of the shop; correct: true changes an automatic match
const ERRORS = { order_required: 'Choose the order this payment is for', order_not_found: 'Order not found', already_decided: 'Already decided' }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireQwAccess(req, res, 'orders')
  if (!user) return
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()
  try {
    const { data: receipt, error } = await db.from('crm_payment_receipts').select('*').eq('id', id).eq('user_id', user.userId).maybeSingle()
    if (error) throw error
    const access = await recordAccess(user)
    if (!receipt || !(await recordVisible(access, 'contact', receipt.contact_id))) return res.status(404).json({ error: 'Receipt not found' })

    if (req.method === 'GET') {
      const candidateIds = (Array.isArray(receipt.candidates) ? receipt.candidates : []).map((c: { orderId: string }) => c.orderId).concat(receipt.matched_order_id || []).filter(Boolean)
      const since = new Date(Date.now() - 60 * 86400000).toISOString()
      const orders = () => applyCodAccess(db.from('crm_orders').select(codSelect('id, order_number, total, currency, customer_name, phone, created_at, status, payment_status', access)).eq('user_id', user.userId), access)
      const matchedShop = receipt.matched_commerce_order_id ? [receipt.matched_commerce_order_id] : []
      const [shopCandidates, shopOpen, { data: candidates }, { data: openOrders }, { data: events }, { data: contact }, same] = await Promise.all([
        commerceOrdersById(user.userId, Array.from(new Set([...candidateIds, ...matchedShop])), access),
        openCommerceOrders(user.userId, { since, limit: 100, access }),
        candidateIds.length ? orders().in('id', candidateIds) : Promise.resolve({ data: [] }),
        orders().eq('payment_status', 'unpaid').not('status', 'in', '(cancelled,no_answer)').gte('created_at', since).order('created_at', { ascending: false }).limit(100),
        db.from('crm_qw_audit').select('id, action, actor_type, actor_id, detail, created_at').eq('user_id', user.userId).eq('entity_id', id).order('created_at').limit(50),
        receipt.contact_id ? db.from('contacts').select('id, name, phone').eq('id', receipt.contact_id).maybeSingle() : Promise.resolve({ data: null }),
        samePayment(db, id).catch(e => { if (isMissingDbObject(e)) return []; throw e }),
      ])
      const actorIds = Array.from(new Set((events || []).map(e => e.actor_id).filter(Boolean)))
      const names: Record<string, string> = {}
      if (actorIds.length) {
        const { data: people } = await db.from('users').select('id, name, email').in('id', actorIds)
        for (const p of people || []) names[p.id] = p.name || p.email
      }
      return res.status(200).json({
        receipt, contact, candidates: [...(candidates || []), ...shopCandidates], openOrders: [...(openOrders || []), ...shopOpen], samePayment: same,
        events: (events || []).map(e => ({ ...e, actor_name: e.actor_id ? names[e.actor_id] || null : null })),
      })
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const action = req.body?.action
    if (action !== 'approve' && action !== 'reject') return res.status(400).json({ error: 'Unknown action' })
    if (['approved', 'rejected'].includes(receipt.status) || (receipt.status === 'auto_matched') !== (req.body?.correct === true)) return res.status(409).json({ error: ERRORS.already_decided, code: 'already_decided' })
    const orderId = typeof req.body?.order_id === 'string' && /^[0-9a-f-]{36}$/i.test(req.body.order_id) ? req.body.order_id : receipt.matched_order_id || receipt.matched_commerce_order_id
    if (action === 'approve' && orderId && access.limited) {
      const order = await payableOrder(db, user.userId, orderId)
      if (order && !(order.kind === 'commerce' ? await recordVisible(access, 'order', order.id) : await codOrderVisible(access, order))) return res.status(400).json({ error: 'Order not found', code: 'order_not_found' })
    }
    const out = await reviewReceipt(db, receipt, { action, orderId, note: req.body?.note || null, actorId: actorOf(user).actorId, notify: req.body?.notify !== false, correct: req.body?.correct === true })
    if ('error' in out) return res.status(out.error === 'already_decided' ? 409 : 400).json({ error: ERRORS[out.error], code: out.error })
    return res.status(200).json({ receipt: out.receipt })
  } catch (e) {
    return dbError(res, e, 'receipt')
  }
}
