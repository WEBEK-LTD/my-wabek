import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Growth } from '@/lib/growth/v1'
import { scheduleReviewRequest } from '@/lib/growth/reviews'
import { loadSettings } from '@/lib/growth/settings'

// POST /api/v1/growth/reviews — { phone, name?, order_id?, delay_hours? } ask a customer for a Google review.
// Respects the cooldown set in Google reviews (one request per customer per N days).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1Growth(req, res, { feature: 'allow_review_requests', permission: 'send', methods: ['POST'] })
  if (!g) return
  const settings = await loadSettings(g.auth.userId)
  const delay = g.body.delay_hours === undefined ? undefined : Math.max(0, Math.min(720, Number(g.body.delay_hours) || 0))
  const r = await scheduleReviewRequest({
    userId: g.auth.userId, settings, phone: String(g.body.phone || ''), name: typeof g.body.name === 'string' ? g.body.name.slice(0, 120) : null,
    trigger: 'api', orderRef: g.body.order_id != null ? String(g.body.order_id).slice(0, 100) : null, delayHours: delay,
  })
  if (!r.ok) return res.status(r.reason === 'failed' ? 500 : 422).json({ ok: false, reason: r.reason })
  return res.status(201).json({ ok: true, id: r.id })
}
