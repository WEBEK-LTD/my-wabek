import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requireVoiceVideo, sendError, usageMonthStart } from '@/lib/voice-video/server'
import { createNumber, numberOut } from '@/lib/voice-video/voice/numbers'
import type { NumberRow } from '@/lib/voice-video/voice/types'

/**
 * GET  /api/voice/numbers   connected phone numbers (with this month's call counts)
 * POST /api/voice/numbers   connect a number (created switched off)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireVoiceVideo(req, res, 'voice')
  if (!ctx) return
  const { db, userId } = ctx
  try {
    if (req.method === 'GET') {
      const rows = check(await db.from('voice_numbers').select('*').eq('user_id', userId).order('created_at')) as NumberRow[]
      const usage = (check(await db.rpc('voice_number_usage', { p_user: userId, p_since: usageMonthStart() })) || []) as { number_id: string; calls: number; minutes: number }[]
      const stats = new Map(usage.map(u => [u.number_id, { calls: Number(u.calls), minutes: Number(u.minutes) }]))
      return res.status(200).json({ numbers: rows.map(n => ({ ...numberOut(n), month: stats.get(n.id) || { calls: 0, minutes: 0 } })), limit: ctx.access.maxNumbers })
    }
    if (req.method === 'POST') {
      const n = await createNumber(ctx, (req.body || {}) as Record<string, unknown>)
      return res.status(201).json({ number: numberOut(n) })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
