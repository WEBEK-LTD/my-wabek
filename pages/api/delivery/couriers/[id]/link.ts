import type { NextApiRequest, NextApiResponse } from 'next'
import { requireDelivery, rotateCourierLink, sendError, isUuid } from '@/lib/delivery/server'
import { allow, body, q } from '@/lib/delivery/api'

/**
 * POST /api/delivery/couriers/:id/link  { send?: boolean } → { url, sent }
 * Creates the courier's secret route link (the previous link stops working);
 * with send, the link goes to the courier on WhatsApp.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const ctx = await requireDelivery(req, res, { write: true })
  if (!ctx) return
  const id = q(req, 'id')
  if (!isUuid(id)) return res.status(404).json({ error: 'Courier not found' })
  try {
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json(await rotateCourierLink(ctx, id, { send: body(req).send === true }))
  } catch (e) { return sendError(res, e) }
}
