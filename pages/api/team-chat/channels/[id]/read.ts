import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAccountPerson, autoDbError, qstr } from '@/lib/crm-automation/server'
import { canSee, loadChannel, markChannelRead } from '@/lib/crm-automation/team-chat'
import { isUuid } from '@/lib/crm-automation/logic'

// POST /api/team-chat/channels/:id/read { until? } — mark the channel read for me, up to the newest message
// shown (its created_at; default: now)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const id = qstr(req.query.id)
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  const ctx = await requireAccountPerson(req, res, 'allow_team_chat')
  if (!ctx) return
  try {
    const c = await loadChannel(ctx.db, ctx.ownerId, id)
    if (!c || !canSee(c, ctx.actorId)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    const until = qstr(req.body?.until)
    await markChannelRead(ctx.db, { ownerId: ctx.ownerId, channelId: id, person: ctx.actorId, until: Number.isNaN(Date.parse(until)) ? new Date().toISOString() : until })
    return res.status(200).json({ ok: true })
  } catch (e) {
    return autoDbError(res, e, 'team chat read')
  }
}
