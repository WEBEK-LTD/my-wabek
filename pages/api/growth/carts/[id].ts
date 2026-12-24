import type { NextApiRequest, NextApiResponse } from 'next'
import { growthGuard, idParam } from '@/lib/growth/api'
import { endCart } from '@/lib/growth/carts'

// POST /api/growth/carts/:id — { action: 'stop' } stop the reminders of one cart.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_cart_recovery', write: true })
  if (!ctx) return
  const id = idParam(req)
  if (!id) return res.status(400).json({ error: 'Invalid id' })
  const r = await endCart(ctx.ownerId, { id }, 'expired')
  if (!r.ok) return res.status(500).json({ error: 'Failed to stop cart reminders' })
  if (!r.id) return res.status(404).json({ error: 'Cart not found or already closed', code: 'cart_closed' })
  return res.status(200).json({ ok: true })
}
