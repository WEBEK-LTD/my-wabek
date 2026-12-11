// PUT /api/field/map/settings { geocoder?, geocoder_key?, auto_geocode?, address_field?, default_country?, start_lat?, start_lng?, start_label?, checkin_radius_m? }
import type { NextApiRequest, NextApiResponse } from 'next'
import { loadFieldSettings, publicSettings, saveFieldSettings } from '@/lib/field-team/geo'
import { HttpError, body, requireField, sendError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PUT') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireField(req, res, 'map')
  if (!ctx) return
  try {
    if (!ctx.isManager) throw new HttpError(403, 'manager_only', 'Only the owner or an admin can change map settings')
    try { await saveFieldSettings(ctx.db, ctx.ownerId, body(req)) } catch (e) {
      if ((e as { code?: string }).code === 'invalid_key') throw new HttpError(400, 'invalid_key', 'This API key does not look right', { field: 'geocoder_key' })
      throw e
    }
    return res.status(200).json({ settings: publicSettings(await loadFieldSettings(ctx.db, ctx.ownerId)) })
  } catch (e) {
    return sendError(res, e, 'field/map/settings')
  }
}
