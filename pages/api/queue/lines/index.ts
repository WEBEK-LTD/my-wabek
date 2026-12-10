import type { NextApiRequest, NextApiResponse } from 'next'
import { ensureSettings, check, requireScheduling, sendError, str, underLimit } from '@/lib/appointments/server'
import { lineSummary, lineUrl, todaysTickets, type LineRow } from '@/lib/appointments/queue'

const intIn = (v: unknown, min: number, max: number, d: number) => { const n = parseInt(String(v ?? d), 10); return Number.isInteger(n) && n >= min && n <= max ? n : null }

// GET /api/queue/lines · POST { name, prefix?, avg_service_min?, notify_ahead?, welcome_text? }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'queue')
  if (!ctx) return
  const { db, userId, access } = ctx
  try {
    if (req.method === 'GET') {
      const settings = await ensureSettings(db, userId)
      const lines = (check(await db.from('queue_lines').select('*').eq('user_id', userId).order('created_at')) || []) as LineRow[]
      const out = await Promise.all(lines.map(async l => ({ ...l, url: lineUrl(l), summary: lineSummary(l, await todaysTickets(db, l, settings.timezone)) })))
      return res.status(200).json({ lines: out, limit: access.maxQueueLines })
    }
    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      const name = str(b.name, 80)
      const avg = intIn(b.avg_service_min, 1, 240, 10), ahead = intIn(b.notify_ahead, 0, 50, 3)
      if (!name || avg === null || ahead === null) return res.status(400).json({ error: 'Invalid values', code: 'invalid_fields', fields: [!name && 'name', avg === null && 'avg_service_min', ahead === null && 'notify_ahead'].filter(Boolean) })
      const { count } = await db.from('queue_lines').select('id', { count: 'exact', head: true }).eq('user_id', userId)
      if (!underLimit(access.maxQueueLines, count || 0)) return res.status(403).json({ error: `Your plan allows ${access.maxQueueLines} queues`, code: 'plan_limit', limit: access.maxQueueLines, upgrade_required: true })
      const row = check(await db.from('queue_lines').insert({
        user_id: userId, name, prefix: str(b.prefix, 3).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'A',
        avg_service_min: avg, notify_ahead: ahead, welcome_text: str(b.welcome_text, 500) || null,
      }).select('*').single()) as LineRow
      return res.status(201).json({ line: { ...row, url: lineUrl(row) } })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
