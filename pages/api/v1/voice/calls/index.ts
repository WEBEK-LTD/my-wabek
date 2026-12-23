import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Auth, callOut } from '@/lib/voice-video/api-v1'
import { check, sendError } from '@/lib/voice-video/server'
import { applyContactAccess, innerContact } from '@/lib/governance/scope'

/** GET /api/v1/voice/calls?from=&to=&outcome=&number_id=&limit=  (newest first, max 200) */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Auth(req, res, 'voice')
  if (!ctx) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const { db, userId, records } = ctx
  const q = req.query as Record<string, string>
  try {
    let query = applyContactAccess(db.from('voice_calls').select(innerContact('*', records)).eq('user_id', userId), records).order('started_at', { ascending: false })
      .limit(Math.max(1, Math.min(200, parseInt(q.limit || '50', 10) || 50)))
    if (q.from && !Number.isNaN(Date.parse(q.from))) query = query.gte('started_at', new Date(q.from).toISOString())
    if (q.to && !Number.isNaN(Date.parse(q.to))) query = query.lt('started_at', new Date(q.to).toISOString())
    if (q.outcome && /^[a-z_]{3,20}$/.test(q.outcome)) query = query.eq('outcome', q.outcome)
    if (q.number_id && /^[0-9a-f-]{36}$/i.test(q.number_id)) query = query.eq('number_id', q.number_id)
    const rows = (check(await query) || []) as unknown as Record<string, unknown>[]
    return res.status(200).json({ calls: rows.map(callOut) })
  } catch (e) { return sendError(res, e) }
}
