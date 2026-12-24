import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Growth } from '@/lib/growth/v1'
import { activeRewards, applyPoints, findAccount, getOrCreateAccount } from '@/lib/growth/loyalty'
import { apiRecordAccess, OUT_OF_SCOPE, recipientOutOfScope } from '@/lib/governance/scope'
import { digits } from '@/lib/growth/core/loyalty-core'

// GET  /api/v1/growth/loyalty?phone=   — points balance + rewards  (contacts:read)
// POST /api/v1/growth/loyalty          — { phone, points (+/-), note? } adjust (contacts:write)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1Growth(req, res, { feature: 'allow_loyalty', permission: req.method === 'GET' ? 'contacts:read' : 'contacts:write', methods: ['GET', 'POST'] })
  if (!g) return
  const phone = digits(req.method === 'GET' ? req.query.phone : g.body.phone)
  if (phone.length < 7) return res.status(400).json({ error: 'phone required (international format, digits)' })
  if (await recipientOutOfScope(await apiRecordAccess(g.auth), { phone })) return res.status(404).json(OUT_OF_SCOPE)
  if (req.method === 'GET') {
    const [account, rewards] = await Promise.all([findAccount(g.auth.userId, phone), activeRewards(g.auth.userId)])
    return res.status(200).json({
      phone, points: account?.points_balance || 0, lifetime_points: account?.lifetime_points || 0, orders: account?.orders_count || 0,
      rewards: rewards.map(r => ({ id: r.id, name: r.name, points_cost: r.points_cost, discount_type: r.discount_type, discount_value: Number(r.discount_value), available: (account?.points_balance || 0) >= r.points_cost })),
    })
  }
  const points = Math.trunc(Number(g.body.points))
  if (!Number.isFinite(points) || points === 0 || Math.abs(points) > 1e6) return res.status(400).json({ error: 'points must be a non-zero integer' })
  const account = await getOrCreateAccount(g.auth.userId, phone, { name: typeof g.body.name === 'string' ? g.body.name.slice(0, 120) : null })
  const r = await applyPoints({ account, points, kind: 'adjust', note: typeof g.body.note === 'string' ? g.body.note : 'api' })
  if (!r.ok) return res.status(r.reason === 'insufficient' ? 400 : 500).json({ error: r.reason === 'insufficient' ? 'Not enough points' : 'Update failed', code: r.reason })
  return res.status(200).json({ phone, points: r.balance })
}
