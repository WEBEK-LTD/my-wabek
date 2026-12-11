import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Delivery } from '@/lib/delivery/api-v1'
import { check, courierOut, sendError } from '@/lib/delivery/server'

/** GET /api/v1/delivery/couriers  (crm:read) → { couriers: [{ id, name, phone, vehicle, zone_ids, is_active, last_lat, last_lng, last_seen_at }] } */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Delivery(req, res, ['GET'])
  if (!ctx) return
  try {
    const rows = (check(await ctx.db.from('delivery_couriers').select('*').eq('user_id', ctx.ownerId).order('name')) || []) as Record<string, unknown>[]
    return res.status(200).json({ couriers: rows.map(c => { const o = courierOut(c); return { id: o.id, name: o.name, phone: o.phone, vehicle: o.vehicle, zone_ids: o.zone_ids, is_active: o.is_active, last_lat: o.last_lat, last_lng: o.last_lng, last_seen_at: o.last_seen_at } }) })
  } catch (e) { return sendError(res, e) }
}
