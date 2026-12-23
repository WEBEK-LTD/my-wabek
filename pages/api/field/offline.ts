// GET /api/field/offline?date=YYYY-MM-DD&scope=mine|all → visits + customer cards (notes, open deals, point) for offline use
import type { NextApiRequest, NextApiResponse } from 'next'
import { offlinePack } from '@/lib/field-team/visits'
import { loadFieldSettings, publicSettings } from '@/lib/field-team/geo'
import { requireField, sendError } from '@/lib/field-team/server'
import { memberCan } from '@/lib/auth'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireField(req, res, 'map')
  if (!ctx) return
  try {
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : new Date().toISOString().slice(0, 10)
    const pack = await offlinePack(ctx, date, req.query.scope === 'all' ? 'all' : 'mine')
    return res.status(200).json({ ...pack, settings: publicSettings(await loadFieldSettings(ctx.db, ctx.ownerId)), me: ctx.actorId, can_edit: memberCan(ctx.user, 'field_team', 'POST') })
  } catch (e) {
    return sendError(res, e, 'field/offline')
  }
}
