import type { NextApiRequest, NextApiResponse } from 'next'
import { requireDelivery, getSettings, reconciliation, settle, sendError, isUuid, isManager } from '@/lib/delivery/server'
import { isDateKey } from '@/lib/delivery/core'
import { allow, body, dateParam, q } from '@/lib/delivery/api'

/**
 * GET  /api/delivery/reconcile?date= → per-courier cash of the day and unsettled cash, by currency, and settlements
 * POST /api/delivery/reconcile  { courier_id, date, received, currency?, note? } → settlement (owner / team admin)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'POST'])) return
  const ctx = await requireDelivery(req, res)
  if (!ctx) return
  try {
    if (req.method === 'POST') {
      if (!isManager(ctx.user)) return res.status(403).json({ error: 'Only the account owner or a team admin can settle cash', code: 'member_forbidden' })
      const b = body(req)
      if (!isUuid(b.courier_id) || !isDateKey(b.date)) return res.status(400).json({ error: 'courier_id and date are required', code: 'invalid_fields', fields: ['courier_id', 'date'] })
      const settlement = await settle(ctx, b.courier_id, b.date, b.received, b.note, typeof b.currency === 'string' ? b.currency : null)
      return res.status(201).json({ settlement })
    }
    const s = await getSettings(ctx.db, ctx.ownerId)
    const date = dateParam(q(req, 'date'), s.timezone)
    return res.status(200).json({ ...(await reconciliation(ctx.db, ctx.ownerId, date, ctx.records)), can_settle: isManager(ctx.user), timezone: s.timezone })
  } catch (e) { return sendError(res, e) }
}
