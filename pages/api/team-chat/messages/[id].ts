import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAccountPerson, autoDbError, check, qstr } from '@/lib/crm-automation/server'
import { isAccountAdmin, messageOut } from '@/lib/crm-automation/team-chat'
import { isUuid } from '@/lib/crm-automation/logic'

// PATCH  /api/team-chat/messages/:id { body } — the author
// DELETE /api/team-chat/messages/:id — the author or an account admin (soft delete)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PATCH' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const id = qstr(req.query.id)
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  const ctx = await requireAccountPerson(req, res, 'allow_team_chat')
  if (!ctx) return
  const { db, ownerId, actorId } = ctx
  try {
    const m = check(await db.from('team_chat_messages').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle())
    if (!m || m.deleted_at) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    if (req.method === 'PATCH') {
      if (m.author_id !== actorId) return res.status(403).json({ error: 'Only the author can edit', code: 'member_forbidden' })
      const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4000) : ''
      if (!body) return res.status(400).json({ error: 'body is required', code: 'invalid_fields' })
      const row = check(await db.from('team_chat_messages').update({ body, edited_at: new Date().toISOString() }).eq('id', id).select('*').single())
      return res.status(200).json({ message: messageOut(row) })
    }
    if (m.author_id !== actorId && !isAccountAdmin(ctx.user)) return res.status(403).json({ error: 'Not allowed', code: 'member_forbidden' })
    check(await db.from('team_chat_messages').update({ deleted_at: new Date().toISOString() }).eq('id', id))
    return res.status(200).json({ ok: true })
  } catch (e) {
    return autoDbError(res, e, 'team chat message')
  }
}
