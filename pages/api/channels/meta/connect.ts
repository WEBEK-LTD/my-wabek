import type { NextApiRequest, NextApiResponse } from 'next'
import { randomBytes } from 'crypto'
import { requireChannels } from '@/lib/channels/plan'
import { signState } from '@/lib/security'
import { metaAuthUrl } from '@/lib/channels/providers/meta'

// GET /api/channels/meta/connect → Facebook Login dialog (Pages + Instagram
// messaging permissions). Comes back to /api/channels/meta/callback.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_omnichannel', write: true })
  if (!ctx) return
  let state: string
  try { state = signState({ u: ctx.ownerId, a: ctx.actorId, n: randomBytes(8).toString('hex') }, 30 * 60) } catch {
    return res.redirect(302, '/dashboard/channels?meta_error=unconfigured')
  }
  const url = await metaAuthUrl(state)
  if (!url) return res.redirect(302, '/dashboard/channels?meta_error=unconfigured')
  return res.redirect(302, url)
}
