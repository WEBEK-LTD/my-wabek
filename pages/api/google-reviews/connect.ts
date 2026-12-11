import type { NextApiRequest, NextApiResponse } from 'next'
import { signState } from '@/lib/security'
import { requireChannels } from '@/lib/channels/plan'
import { gbpAuthUrl, gbpConfig } from '@/lib/google-reviews/google'
import { STATE_KIND } from '@/lib/google-reviews/core'

// POST /api/google-reviews/connect → { url } of Google's consent screen (state signed, 15 min).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_google_reviews', write: true })
  if (!ctx) return
  if (!(await gbpConfig())) return res.status(503).json({ error: 'Google Business Profile is not configured on this server', code: 'google_not_configured' })
  const url = await gbpAuthUrl(signState({ k: STATE_KIND, uid: ctx.ownerId }, 900))
  return res.status(200).json({ url })
}
