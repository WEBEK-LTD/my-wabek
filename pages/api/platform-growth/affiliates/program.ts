// GET /api/platform-growth/affiliates/program — public: the affiliate program's
// current terms (rate, tiers, cookie length, hold, minimum payout) for /affiliates.
import type { NextApiRequest, NextApiResponse } from 'next'
import { allowMethods } from '@/lib/platform-growth/http'
import { getProgramSettings, publicTerms } from '@/lib/platform-growth/affiliates/settings'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET'])) return
  const s = await getProgramSettings()
  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300')
  return res.status(200).json({ program: publicTerms(s) })
}
