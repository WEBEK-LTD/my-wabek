import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { applyStoreNews } from '@/lib/crm-qw/cod'
import { publicOrder, v1Auth, v1Body } from '@/lib/crm-qw/api-v1'
import { apiRecordAccess, codOrderVisible } from '@/lib/governance/scope'

// GET  /api/v1/orders/:id — one order (id, or ?by=external_id&source=woocommerce)
// POST /api/v1/orders/:id { action: 'cancel' | 'mark_paid' | 'complete' } — e.g. the store cancelled it, it was paid elsewhere, or delivered and paid.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const auth = await v1Auth(req, res, req.method === 'GET' ? 'contacts:read' : 'send', 'orders')
  if (!auth) return
  const db = supabaseAdmin()
  const id = String(req.query.id || '').slice(0, 120)
  let q = db.from('crm_orders').select('*').eq('user_id', auth.userId)
  if (req.query.by === 'external_id') q = q.eq('external_id', id).eq('source', String(req.query.source || 'api'))
  else if (/^[0-9a-f-]{36}$/i.test(id)) q = q.eq('id', id)
  else return res.status(400).json({ error: 'Invalid id' })
  const { data: order, error } = await q.maybeSingle()
  if (error) return res.status(503).json({ error: 'Orders are not available right now' })
  if (!order || !(await codOrderVisible(await apiRecordAccess(auth), order))) return res.status(404).json({ error: 'Order not found' })
  if (req.method === 'GET') return res.status(200).json({ order: publicOrder(order) })
  if (req.method === 'POST') {
    const action = String(v1Body(req).action || '')
    const news = action === 'cancel' ? { cancelled: true } : action === 'mark_paid' ? { paid: true } : action === 'complete' ? { paid: true, shipped: true } : null
    if (!news) return res.status(400).json({ error: 'action must be cancel, mark_paid or complete' })
    // The caller is the store itself: the change is never pushed back to it.
    const updated = await applyStoreNews(db, order, news, { actorType: 'api', actorId: auth.actualUserId || null })
    return res.status(200).json({ order: publicOrder(updated) })
  }
  return res.status(405).json({ error: 'Method not allowed' })
}
