import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAccountPerson, autoDbError, check, qstr } from '@/lib/crm-automation/server'
import { canSee, isAccountAdmin, loadChannel } from '@/lib/crm-automation/team-chat'
import { isUuid } from '@/lib/crm-automation/logic'

// PATCH /api/team-chat/channels/:id { name?, topic?, archived? } — channel creator or account admin; never the default channel's archive
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' })
  const id = qstr(req.query.id)
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  const ctx = await requireAccountPerson(req, res, 'allow_team_chat')
  if (!ctx) return
  const { db, ownerId, actorId } = ctx
  try {
    const c = await loadChannel(db, ownerId, id)
    if (!c || !canSee(c, actorId) || c.kind !== 'channel') return res.status(404).json({ error: 'Not found', code: 'not_found' })
    if (c.created_by !== actorId && !isAccountAdmin(ctx.user)) return res.status(403).json({ error: 'Only the channel creator or an admin can change it', code: 'member_forbidden' })
    const b = (req.body || {}) as Record<string, unknown>
    const patch: Record<string, unknown> = {}
    if (typeof b.name === 'string') {
      const name = b.name.trim().replace(/^#/, '').replace(/\s+/g, '-').toLowerCase().slice(0, 60)
      if (name) patch.name = name
    }
    if (b.topic !== undefined) patch.topic = typeof b.topic === 'string' ? b.topic.trim().slice(0, 200) || null : null
    if (b.archived === true && !c.is_default) patch.archived_at = new Date().toISOString()
    if (!Object.keys(patch).length) return res.status(200).json({ channel: c })
    const row = check(await db.from('team_chat_channels').update(patch).eq('id', id).eq('user_id', ownerId).select('*').single())
    return res.status(200).json({ channel: row })
  } catch (e) {
    return autoDbError(res, e, 'team chat channel')
  }
}
