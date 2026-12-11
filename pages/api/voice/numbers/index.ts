import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requireVoiceVideo, sendError } from '@/lib/voice-video/server'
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
      const since = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString()
      const { data: calls } = await db.from('voice_calls').select('number_id, billable_minutes').eq('user_id', userId).gte('started_at', since).limit(20000)
      const stats = new Map<string, { calls: number; minutes: number }>()
      for (const c of (calls || []) as { number_id: string | null; billable_minutes: number }[]) {
        if (!c.number_id) continue
        const s = stats.get(c.number_id) || { calls: 0, minutes: 0 }
        s.calls++; s.minutes += Number(c.billable_minutes) || 0
        stats.set(c.number_id, s)
      }
      return res.status(200).json({ numbers: rows.map(n => ({ ...numberOut(n), month: stats.get(n.id) || { calls: 0, minutes: 0 } })), limit: ctx.access.maxNumbers })
    }
    if (req.method === 'POST') {
      const n = await createNumber(ctx, (req.body || {}) as Record<string, unknown>)
      return res.status(201).json({ number: numberOut(n) })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
