import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels } from '@/lib/channels/plan'
import { signState } from '@/lib/security'
import { sheetsAuthUrl } from '@/lib/automation-hooks/sheets'

// POST /api/zapier/sheets/google/connect → { url }   Google consent screen (spreadsheets scope).
// 503 google_not_configured when the platform has no GOOGLE_SHEETS_CLIENT_ID / _SECRET.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'integrations', feature: 'allow_google_sheets', write: true })
  if (!ctx) return
  const url = await sheetsAuthUrl(signState({ k: 'gsheets', u: ctx.ownerId, a: ctx.actorId }, 900))
  if (!url) return res.status(503).json({ error: 'Google sign-in is not configured on this server', code: 'google_not_configured' })
  return res.status(200).json({ url })
}
