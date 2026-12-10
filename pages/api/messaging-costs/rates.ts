import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { loadRates } from '@/lib/number-health/server/costs'

// GET /api/messaging-costs/rates — the rate card used for estimates and costs.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'send_quality')
  if (!user) return
  const { rates, fromDb } = await loadRates()
  res.setHeader('Cache-Control', 'private, max-age=300')
  return res.status(200).json({ rates, seeded: !fromDb, currency: 'USD' })
}
