import { toLatinDigits } from '@/lib/bot-text'
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { pageParams, v1Auth } from '@/lib/integrations/v1'
import { apiRecordAccess, applyContactAccess, innerContact } from '@/lib/governance/scope'

const STAGES = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded', 'unknown']

// GET /api/v1/integrations/orders — orders synced from connected stores (Salla, Zid, Shopify, Trendyol, ikas, Foodics).
// Query: stage, connection_id, phone, updated_since (ISO), page, limit (≤100). Permission: contacts:read.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'OPTIONS') return res.status(204).end()
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await v1Auth(req, res, 'contacts:read')
  if (!auth) return
  const { limit, page } = pageParams(req)
  const db = supabaseAdmin()
  try {
    const access = await apiRecordAccess(auth)
    let q = applyContactAccess(db.from('integration_records').select(innerContact('id, connection_id, external_id, data, stage, phone, contact_id, synced_at, created_at', access), { count: 'exact' })
      .eq('user_id', auth.userId).eq('kind', 'order'), access)
    if (req.query.stage && STAGES.includes(String(req.query.stage))) q = q.eq('stage', String(req.query.stage))
    if (req.query.connection_id && /^[0-9a-f-]{36}$/i.test(String(req.query.connection_id))) q = q.eq('connection_id', String(req.query.connection_id))
    if (req.query.phone) q = q.eq('phone', toLatinDigits(String(req.query.phone)).replace(/\D/g, ''))
    if (req.query.updated_since && !Number.isNaN(Date.parse(String(req.query.updated_since)))) q = q.gte('synced_at', new Date(String(req.query.updated_since)).toISOString())
    const { data, count, error } = await q.order('synced_at', { ascending: false }).range((page - 1) * limit, page * limit - 1)
    if (error) throw error
    const { data: conns } = await db.from('integration_connections').select('id, provider').eq('user_id', auth.userId)
    const prov = new Map((conns || []).map(c => [c.id, c.provider]))
    return res.status(200).json({
      orders: ((data || []) as unknown as Record<string, unknown>[]).map(r => ({
        id: r.id, provider: prov.get(r.connection_id as string) || null, connection_id: r.connection_id, external_id: r.external_id,
        stage: r.stage, contact_id: r.contact_id, synced_at: r.synced_at, ...(r.data as object),
      })),
      pagination: { page, limit, total: count || 0, has_more: page * limit < (count || 0) },
    })
  } catch (e) {
    if (isMissingDbObject(e)) return res.status(200).json({ orders: [], pagination: { page, limit, total: 0, has_more: false } })
    console.error('[v1 orders]', (e as Error)?.message)
    return res.status(500).json({ error: 'Internal error' })
  }
}
