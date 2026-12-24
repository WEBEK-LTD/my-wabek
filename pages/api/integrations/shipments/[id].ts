import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { connectorAuth, sendError } from '@/lib/integrations/api'
import { contextFor, getConnection } from '@/lib/integrations/server'
import { SHIPPING_CONNECTORS } from '@/lib/integrations/providers'
import { applyTracking } from '@/lib/integrations/engine'

// POST   /api/integrations/shipments/:id — refresh tracking now
// PATCH  /api/integrations/shipments/:id — { notify_whatsapp }
// DELETE /api/integrations/shipments/:id — stop tracking (removes the row)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['POST', 'PATCH', 'DELETE'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const user = await connectorAuth(req, res, { write: true })
  if (!user) return
  const db = supabaseAdmin()
  try {
    const id = String(req.query.id || '')
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    const { data: s, error: failed } = await db.from('integration_shipments').select('*').eq('id', id).eq('user_id', user.userId).maybeSingle()
    if (failed) throw failed
    if (!s) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    if (req.method === 'DELETE') {
      const { error } = await db.from('integration_shipments').delete().eq('id', s.id)
      if (error) throw error
      return res.status(200).json({ ok: true })
    }
    if (req.method === 'PATCH') {
      const { data } = await db.from('integration_shipments').update({ notify_whatsapp: req.body?.notify_whatsapp !== false, updated_at: new Date().toISOString() }).eq('id', s.id).select('*').single()
      return res.status(200).json({ shipment: data })
    }
    const row = await getConnection(user.userId, s.connection_id, db)
    if (!row || row.status === 'disconnected') return res.status(400).json({ error: 'The carrier is disconnected', code: 'not_found' })
    const [t] = await SHIPPING_CONNECTORS[row.provider]!.track(await contextFor(row, db), [s.tracking_number])
    if (t) await applyTracking(db, row, t)
    else await db.from('integration_shipments').update({ last_checked_at: new Date().toISOString() }).eq('id', s.id)
    const { data } = await db.from('integration_shipments').select('*').eq('id', s.id).single()
    return res.status(200).json({ shipment: data })
  } catch (e) {
    return sendError(res, e, 'shipment')
  }
}
