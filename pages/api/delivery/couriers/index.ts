import type { NextApiRequest, NextApiResponse } from 'next'
import { requireDelivery, createCourier, courierOut, sendError, check } from '@/lib/delivery/server'
import { allow, body } from '@/lib/delivery/api'

/**
 * GET  /api/delivery/couriers → { couriers, zones, members, access }
 * POST /api/delivery/couriers   { name, phone, vehicle?, zone_ids?, language?, member_user_id? }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'POST'])) return
  const ctx = await requireDelivery(req, res)
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    if (req.method === 'POST') return res.status(201).json({ courier: await createCourier(ctx, body(req)) })
    const [couriers, zones, team, owner] = await Promise.all([
      db.from('delivery_couriers').select('*').eq('user_id', ownerId).order('is_active', { ascending: false }).order('name'),
      db.from('commerce_delivery_zones').select('id, name, is_active').eq('user_id', ownerId).order('sort_order'),
      db.from('team_members').select('user_id, name, email').eq('owner_id', ownerId).eq('status', 'active').not('user_id', 'is', null).limit(200),
      db.from('users').select('id, name, email').eq('id', ownerId).maybeSingle(),
    ])
    const members = [
      ...(owner.data ? [{ id: owner.data.id, name: owner.data.name || owner.data.email, email: owner.data.email, owner: true }] : []),
      ...((team.data || []) as { user_id: string; name: string | null; email: string }[]).map(m => ({ id: m.user_id, name: m.name || m.email, email: m.email, owner: false })),
    ]
    return res.status(200).json({
      couriers: ((check(couriers) || []) as Record<string, unknown>[]).map(courierOut),
      zones: zones.error ? [] : zones.data || [], members, access: ctx.access,
    })
  } catch (e) { return sendError(res, e) }
}
