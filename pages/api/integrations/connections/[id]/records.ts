import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { connectorAuth, sendError } from '@/lib/integrations/api'
import { getConnection } from '@/lib/integrations/server'
import { toLatinDigits } from '@/lib/bot-text'
import { applyContactAccess, FULL_ACCESS, innerContact, recordAccess } from '@/lib/governance/scope'

const KINDS = ['order', 'customer', 'cart', 'product', 'invoice', 'contact', 'deal']

// GET /api/integrations/connections/:id/records?kind=order&page=1&q= — the raw sync store, newest first.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await connectorAuth(req, res)
  if (!user) return
  const db = supabaseAdmin()
  try {
    const row = await getConnection(user.userId, String(req.query.id || ''), db)
    if (!row) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    const kind = KINDS.includes(String(req.query.kind)) ? String(req.query.kind) : 'order'
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1)
    const size = 25
    const access = kind === 'product' ? FULL_ACCESS : await recordAccess(user)
    let q = applyContactAccess(db.from('integration_records').select(innerContact('id, kind, external_id, data, stage, phone, contact_id, local_ref, synced_at, created_at', access), { count: 'exact' })
      .eq('connection_id', row.id).eq('kind', kind), access)
    const search = String(req.query.q || '').trim().replace(/[^\p{L}\p{N}\s@+.#_-]/gu, '').slice(0, 60)
    if (search) {
      // What the list shows: the number or name of the record, its customer, their phone.
      const digits = toLatinDigits(search).replace(/\D/g, '')
      q = q.or([
        ...['external_id', 'data->>number', 'data->>name', 'data->>title', 'data->>reference', 'data->customer->>name', 'data->>email'].map(f => `${f}.ilike."%${search}%"`),
        ...(digits.length >= 4 ? [`phone.ilike."%${digits}%"`] : []),
      ].join(','))
    }
    const { data, count, error } = await q.order('synced_at', { ascending: false }).range((page - 1) * size, page * size - 1)
    if (error) throw error
    return res.status(200).json({ records: data || [], total: count || 0, page, page_size: size })
  } catch (e) {
    return sendError(res, e, 'records')
  }
}
