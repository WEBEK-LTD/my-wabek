import { toLatinDigits } from '@/lib/bot-text'
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { createOrder, parseOrderInput, ORDER_SOURCES, type OrderSource } from '@/lib/crm-qw/cod'
import { publicOrder, v1Auth, v1Body } from '@/lib/crm-qw/api-v1'
import { apiRecordAccess, applyCodAccess, codSelect } from '@/lib/governance/scope'

// POST /api/v1/orders — create an order; a COD order gets the WhatsApp confirmation (Confirm / Cancel).
// GET  /api/v1/orders?status=&phone=&limit=&offset= — list orders.
// Docs: content/docs/{en,ar}/api/orders.md
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const auth = await v1Auth(req, res, req.method === 'GET' ? 'contacts:read' : 'send', 'orders')
  if (!auth) return
  const db = supabaseAdmin()
  const access = await apiRecordAccess(auth)
  if (req.method === 'POST') {
    const body = v1Body(req)
    const src = String(body.source || 'api')
    const source: OrderSource = (ORDER_SOURCES as readonly string[]).includes(src) && src !== 'manual' ? src as OrderSource : 'api'
    const input = parseOrderInput(body, source)
    if (typeof input === 'string') return res.status(400).json({ error: input, code: 'invalid_order' })
    const r = await createOrder(auth.userId, input, { type: source === 'api' ? 'api' : 'store', id: auth.actualUserId || null }, access)
    if (!r.ok) return res.status(r.code === 'db_error' || r.code === 'not_migrated' ? 503 : 400).json({ error: r.error, code: r.code })
    return res.status(r.created ? 201 : 200).json({ order: publicOrder(r.order), created: r.created })
  }
  if (req.method === 'GET') {
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50))
    const offset = Math.max(0, parseInt(String(req.query.offset || '0'), 10) || 0)
    let q = applyCodAccess(db.from('crm_orders').select(codSelect('*', access), { count: 'exact' }).eq('user_id', auth.userId), access)
    if (typeof req.query.status === 'string' && /^[a-z_]{3,30}$/.test(req.query.status)) q = q.eq('status', req.query.status)
    if (typeof req.query.phone === 'string') q = q.eq('phone', toLatinDigits(req.query.phone).replace(/\D/g, ''))
    if (typeof req.query.external_id === 'string') q = q.eq('external_id', req.query.external_id.slice(0, 120))
    const { data, count, error } = await q.order('created_at', { ascending: false }).range(offset, offset + limit - 1)
    if (error) return res.status(503).json({ error: 'Orders are not available right now' })
    return res.status(200).json({ orders: (data || []).map(publicOrder), total: count || 0, limit, offset })
  }
  return res.status(405).json({ error: 'Method not allowed' })
}
