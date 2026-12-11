import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requireVoiceVideo, sendError } from '@/lib/voice-video/server'
import { numberOut, updateNumber } from '@/lib/voice-video/voice/numbers'
import type { NumberRow } from '@/lib/voice-video/voice/types'

/**
 * GET    /api/voice/numbers/{id}
 * PUT    /api/voice/numbers/{id}   settings, business hours, handoff rules, switch on/off
 * DELETE /api/voice/numbers/{id}   (its call logs are kept)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireVoiceVideo(req, res, 'voice')
  if (!ctx) return
  const { db, userId } = ctx
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const cur = check(await db.from('voice_numbers').select('*').eq('id', id).eq('user_id', userId).maybeSingle()) as NumberRow | null
    if (!cur) return res.status(404).json({ error: 'Not found' })
    if (req.method === 'GET') return res.status(200).json({ number: numberOut(cur) })
    if (req.method === 'PUT') return res.status(200).json({ number: numberOut(await updateNumber(ctx, cur, (req.body || {}) as Record<string, unknown>)) })
    if (req.method === 'DELETE') {
      check(await db.from('voice_numbers').delete().eq('id', id).eq('user_id', userId))
      return res.status(200).json({ ok: true })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
