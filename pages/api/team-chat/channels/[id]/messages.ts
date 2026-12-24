import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAccountPerson, autoDbError, check, fieldErrors, qstr } from '@/lib/crm-automation/server'
import { accountPeople, canSee, formerPeople, loadChannel, messageOut, postMessage } from '@/lib/crm-automation/team-chat'
import { isUuid } from '@/lib/crm-automation/logic'

// GET  /api/team-chat/channels/:id/messages?after=<iso> (new, for polling) | ?before=<iso> (older) — 50 per page, oldest first
//      with after, ?since=<iso>: also `changed`, the messages edited or deleted since then. `now` is the next `since`;
//      `former` are the authors who left the team.
// POST /api/team-chat/channels/:id/messages { body, refs?: [{ type, id, label }] }  (mentions: "@[Name](user id)")
/** A `created_at` we sent keeps its microseconds: cut to milliseconds, the same message would come again. */
const exact = (v: string) => (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?(Z|[+-]\d\d:\d\d)$/.test(v) ? v : new Date(v).toISOString())

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const id = qstr(req.query.id)
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  const ctx = await requireAccountPerson(req, res, 'allow_team_chat')
  if (!ctx) return
  const { db, ownerId, actorId } = ctx
  try {
    const channel = await loadChannel(db, ownerId, id)
    if (!channel || !canSee(channel, actorId) || channel.archived_at) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    const people = await accountPeople(db, ownerId)
    if (!people.some(p => p.id === actorId)) return res.status(403).json({ error: 'Not a member of this account', code: 'member_forbidden' })
    if (req.method === 'POST') {
      if (channel.kind === 'dm' && !(channel.members || []).every(m => people.some(p => p.id === m))) return res.status(409).json({ error: 'This person has left the team', code: 'member_left' })
      const body = typeof req.body?.body === 'string' ? req.body.body : ''
      if (!body.trim()) return fieldErrors(res, [{ field: 'body', code: 'required' }])
      const me = people.find(p => p.id === actorId)!
      const msg = await postMessage(db, { ownerId, channel, author: actorId, authorName: me.name, body, refs: req.body?.refs, people })
      return res.status(201).json({ message: messageOut(msg) })
    }
    const former = (rows: Record<string, unknown>[]) => formerPeople(db, people, rows.map(m => m.author_id as string | null))
    const now = new Date().toISOString()
    let q = db.from('team_chat_messages').select('*').eq('channel_id', id).eq('user_id', ownerId)
    const after = qstr(req.query.after), before = qstr(req.query.before), since = Date.parse(qstr(req.query.since))
    if (after && !Number.isNaN(Date.parse(after))) {
      const rows = check(await q.gt('created_at', exact(after)).order('created_at', { ascending: true }).limit(100)) || []
      let changed: Record<string, unknown>[] = []
      if (!Number.isNaN(since)) {
        // A little overlap: a change that was being saved during the last request.
        const from = new Date(since - 10_000).toISOString()
        changed = check(await db.from('team_chat_messages').select('*').eq('channel_id', id).eq('user_id', ownerId)
          .or(`edited_at.gt.${from},deleted_at.gt.${from}`).order('created_at', { ascending: false }).limit(200)) || []
      }
      return res.status(200).json({ messages: rows.map(messageOut), changed: changed.map(messageOut), former: await former(rows), now, has_more: false })
    }
    if (before && !Number.isNaN(Date.parse(before))) q = q.lt('created_at', exact(before))
    const rows = check(await q.order('created_at', { ascending: false }).limit(51)) || []
    return res.status(200).json({ messages: rows.slice(0, 50).reverse().map(messageOut), former: await former(rows), now, has_more: rows.length > 50 })
  } catch (e) {
    return autoDbError(res, e, 'team chat messages')
  }
}
