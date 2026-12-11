import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAccountPerson, autoDbError, check, qstr } from '@/lib/crm-automation/server'
import { canSee, loadChannel } from '@/lib/crm-automation/team-chat'
import { isUuid } from '@/lib/crm-automation/logic'

// POST /api/team-chat/channels/:id/read — mark the channel read for me
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const id = qstr(req.query.id)
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  const ctx = await requireAccountPerson(req, res, 'allow_team_chat')
  if (!ctx) return
  try {
    const c = await loadChannel(ctx.db, ctx.ownerId, id)
    if (!c || !canSee(c, ctx.actorId)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    check(await ctx.db.from('team_chat_reads').upsert({ channel_id: id, member_id: ctx.actorId, user_id: ctx.ownerId, last_read_at: new Date().toISOString() }, { onConflict: 'channel_id,member_id' }))
    return res.status(200).json({ ok: true })
  } catch (e) {
    return autoDbError(res, e, 'team chat read')
  }
}
