// POST /api/field/visits/route { order: [visitId, …] } → saves the day's route order (positions 1..n)
import type { NextApiRequest, NextApiResponse } from 'next'
import { saveRouteOrder } from '@/lib/field-team/visits'
import { body, requireField, sendError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireField(req, res, 'map')
  if (!ctx) return
  try {
    return res.status(200).json({ saved: await saveRouteOrder(ctx, body(req).order) })
  } catch (e) {
    return sendError(res, e, 'field/visits/route')
  }
}
