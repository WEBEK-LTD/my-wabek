import type { NextApiRequest, NextApiResponse } from 'next'
import { requireVoiceVideo, sendError } from '@/lib/voice-video/server'
import { buildOverview } from '@/lib/voice-video/overview'

// GET /api/voice-video/overview — plan, switches, usage, estimates, connected providers.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireVoiceVideo(req, res, null)
  if (!ctx) return
  try { return res.status(200).json(await buildOverview(ctx)) } catch (e) { return sendError(res, e) }
}
