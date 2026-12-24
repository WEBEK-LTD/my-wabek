import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { pageParams, v1Auth } from '@/lib/integrations/v1'
import { SHIPPING_CONNECTORS } from '@/lib/integrations/providers'
import { integrationGate, planError } from '@/lib/integrations/server'
import { normalizePhone } from '@/lib/integrations/util'
import { accountCountryCode } from '@/lib/country-code'

// GET  /api/v1/integrations/shipments — tracked shipments (permission contacts:read).
// POST /api/v1/integrations/shipments — follow an AWB and send WhatsApp tracking updates (permission send):
//   { carrier: "aramex"|"smsa"|"bosta"|"yurtici"|"mng", tracking_number, recipient_phone, recipient_name?, order_reference?, notify? }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'OPTIONS') return res.status(204).end()
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await v1Auth(req, res, req.method === 'GET' ? 'contacts:read' : 'send')
  if (!auth) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') {
      const { limit, page } = pageParams(req)
      let q = db.from('integration_shipments').select('id, connection_id, order_reference, tracking_number, tracking_url, stage, status_text, recipient_phone, recipient_name, notify_whatsapp, last_checked_at, delivered_at, created_at, updated_at', { count: 'exact' })
        .eq('user_id', auth.userId)
      if (req.query.tracking_number) q = q.eq('tracking_number', String(req.query.tracking_number).slice(0, 60))
      const { data, count, error } = await q.order('created_at', { ascending: false }).range((page - 1) * limit, page * limit - 1)
      if (error) throw error
      return res.status(200).json({ shipments: data || [], pagination: { page, limit, total: count || 0, has_more: page * limit < (count || 0) } })
    }
    const b = (req.body || {}) as Record<string, unknown>
    const carrier = String(b.carrier || '')
    const tn = String(b.tracking_number || '').replace(/\s+/g, '').slice(0, 60)
    if (!SHIPPING_CONNECTORS[carrier as keyof typeof SHIPPING_CONNECTORS]) return res.status(400).json({ error: 'Unknown carrier', code: 'invalid_carrier' })
    if (!tn) return res.status(400).json({ error: 'tracking_number is required', code: 'missing_fields' })
    const gate = await integrationGate(auth.userId, db)
    if (!gate.features.allow_shipping_connectors) return res.status(403).json(planError('allow_shipping_connectors'))
    const { data: conn } = await db.from('integration_connections').select('id').eq('user_id', auth.userId).eq('provider', carrier).eq('status', 'connected').limit(1).maybeSingle()
    if (!conn) return res.status(400).json({ error: `Connect ${carrier} in WABEK first`, code: 'carrier_not_connected' })
    const phone = normalizePhone(b.recipient_phone, await accountCountryCode(db, auth.userId))
    const { data, error } = await db.from('integration_shipments').upsert({
      user_id: auth.userId, connection_id: conn.id, tracking_number: tn,
      tracking_url: SHIPPING_CONNECTORS[carrier as keyof typeof SHIPPING_CONNECTORS]!.trackingUrl(tn),
      order_reference: typeof b.order_reference === 'string' ? b.order_reference.slice(0, 60) : null,
      recipient_phone: phone || null, recipient_name: typeof b.recipient_name === 'string' ? b.recipient_name.slice(0, 120) : null,
      notify_whatsapp: b.notify !== false,
    }, { onConflict: 'connection_id,tracking_number' }).select('id, tracking_number, tracking_url, stage, created_at').single()
    if (error) throw error
    return res.status(201).json({ shipment: data })
  } catch (e) {
    if (isMissingDbObject(e)) return res.status(503).json({ error: 'Not available yet', code: 'not_migrated' })
    console.error('[v1 shipments]', (e as Error)?.message)
    return res.status(500).json({ error: 'Internal error' })
  }
}
