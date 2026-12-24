import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { connectorAuth, sendError, str } from '@/lib/integrations/api'
import { getConnection, integrationGate, planError } from '@/lib/integrations/server'
import { SHIPPING_CONNECTORS } from '@/lib/integrations/providers'
import { applyTracking, createShipment } from '@/lib/integrations/engine'
import { contextFor } from '@/lib/integrations/server'
import { callingCode, normalizePhone } from '@/lib/integrations/util'
import { accountCountryCode } from '@/lib/country-code'
import type { NormalizedOrder } from '@/lib/integrations/types'

// GET  /api/integrations/shipments?page=&q=&connection_id= — shipments, newest first
// POST /api/integrations/shipments — { connection_id, order_record_id?, mode: 'create' | 'track', ... }
//   create: book an AWB with the carrier (receiver from the order, or the body)
//   track:  follow an AWB created elsewhere ({ tracking_number, recipient_phone?, recipient_name? })
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await connectorAuth(req, res)
  if (!user) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') {
      const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1)
      const size = 25
      let q = db.from('integration_shipments').select('*', { count: 'exact' }).eq('user_id', user.userId)
      if (req.query.connection_id) q = q.eq('connection_id', String(req.query.connection_id))
      const search = String(req.query.q || '').replace(/[^\w-]/g, '').slice(0, 40)
      if (search) q = q.or(`tracking_number.ilike.%${search}%,order_reference.ilike.%${search}%,recipient_phone.ilike.%${search}%`)
      const { data, count, error } = await q.order('created_at', { ascending: false }).range((page - 1) * size, page * size - 1)
      if (error) throw error
      return res.status(200).json({ shipments: data || [], total: count || 0, page, page_size: size })
    }

    const b = (req.body || {}) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    const row = await getConnection(user.userId, str(b.connection_id, 40), db)
    if (!row || row.status === 'disconnected' || row.category !== 'shipping') return res.status(404).json({ error: 'Carrier not found', code: 'not_found' })
    const gate = await integrationGate(user.userId, db)
    if (!gate.features.allow_shipping_connectors) return res.status(403).json(planError('allow_shipping_connectors'))
    const carrier = SHIPPING_CONNECTORS[row.provider]!

    let order: NormalizedOrder | null = null
    let orderRecordId: string | null = null
    if (b.order_record_id) {
      const { data: rec } = await db.from('integration_records').select('id, data').eq('id', str(b.order_record_id, 40)).eq('user_id', user.userId).eq('kind', 'order').maybeSingle()
      if (!rec) return res.status(404).json({ error: 'Order not found', code: 'not_found' })
      order = rec.data as NormalizedOrder
      orderRecordId = rec.id
    }

    const address = order?.shippingAddress
    // A number typed without its country code belongs where the parcel goes, else to the account's country.
    const codeFor = async (country?: string) => callingCode(country) || callingCode(address?.country) || await accountCountryCode(db, user.userId)

    if (b.mode === 'track') {
      const tn = str(b.tracking_number, 60).replace(/\s+/g, '')
      if (!tn) return res.status(400).json({ error: 'Tracking number is required', code: 'missing_fields', fields: ['tracking_number'] })
      const { data, error } = await db.from('integration_shipments').upsert({
        user_id: user.userId, connection_id: row.id, order_record_id: orderRecordId, order_reference: str(b.reference, 60) || order?.number || null,
        tracking_number: tn, tracking_url: carrier.trackingUrl(tn),
        recipient_phone: normalizePhone(b.recipient_phone, await codeFor()) || order?.customer.phone || null,
        recipient_name: str(b.recipient_name, 120) || order?.customer.name || null, notify_whatsapp: b.notify !== false,
      }, { onConflict: 'connection_id,tracking_number' }).select('*').single()
      if (error) throw error
      try {
        const [t] = await carrier.track(await contextFor(row, db), [tn])
        if (t) await applyTracking(db, row, t)
      } catch { /* the cron retries */ }
      const { data: fresh } = await db.from('integration_shipments').select('*').eq('id', data.id).single()
      return res.status(201).json({ shipment: fresh })
    }

    const r = b.receiver || {}
    const receiver = {
      name: str(r.name, 120) || order?.customer.name || order?.shippingAddress?.name || '',
      phone: normalizePhone(r.phone, await codeFor(str(r.country, 2))) || order?.shippingAddress?.phone || order?.customer.phone || '',
      email: str(r.email, 200) || order?.customer.email,
      line1: str(r.line1, 300) || order?.shippingAddress?.line1 || '',
      line2: str(r.line2, 300) || order?.shippingAddress?.line2,
      city: str(r.city, 100) || order?.shippingAddress?.city || '',
      district: str(r.district, 100) || order?.shippingAddress?.district,
      postalCode: str(r.postal_code, 20) || order?.shippingAddress?.postalCode,
      country: (str(r.country, 2) || order?.shippingAddress?.country || '').toUpperCase(),
    }
    const missing = ['name', 'phone', 'line1', 'city'].filter(k => !(receiver as Record<string, unknown>)[k])
    if (missing.length) return res.status(400).json({ error: 'Receiver details are incomplete', code: 'missing_fields', fields: missing })
    const codAmount = b.cod_amount !== undefined ? Math.max(0, parseFloat(String(b.cod_amount)) || 0) : (order?.isCod && !order.paid ? order.total.amount : 0)
    const shipment = await createShipment(db, row, {
      reference: str(b.reference, 60) || order?.number || `WABEK-${Date.now()}`,
      receiver, weightKg: Math.min(100, Math.max(0.1, parseFloat(String(b.weight_kg)) || Number(row.settings?.default_weight_kg) || 1)),
      pieces: Math.min(50, Math.max(1, parseInt(String(b.pieces), 10) || 1)),
      description: str(b.description, 200) || (order?.items || []).map(i => i.name).join(', ').slice(0, 200) || undefined,
      codAmount, currency: order?.total.currency || str(b.currency, 3) || undefined, declaredValue: order?.total.amount,
    }, { orderRecordId, notify: b.notify !== false })
    return res.status(201).json({ shipment })
  } catch (e) {
    return sendError(res, e, 'shipments')
  }
}
