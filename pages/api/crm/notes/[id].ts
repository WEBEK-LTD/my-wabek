import type { NextApiRequest, NextApiResponse } from 'next'
import { isUuidLike, parseMentions } from '@/lib/crm/core'
import { notifyMentions } from '@/lib/crm/notify'
import { accountPeople, crmDbError, requireCrm, str } from '@/lib/crm/server'
import { recordAccess, recordVisible } from '@/lib/governance/scope'

/**
 * PATCH  /api/crm/notes/:id { body?, pinned? } — text: the author (or the
 *        owner / a team admin); pin: anyone with CRM edit. Newly mentioned
 *        people are notified.
 * DELETE /api/crm/notes/:id — the author, the owner or a team admin.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PATCH' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res)
  if (!ctx) return
  const { db, ownerId } = ctx
  const id = str(req.query.id)
  if (!isUuidLike(id)) return res.status(404).json({ error: 'Note not found' })
  const { data: note, error } = await db.from('crm_notes').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle()
  if (error) return crmDbError(res, error, 'note load')
  if (!note) return res.status(404).json({ error: 'Note not found' })
  // Open to whoever may open its customer or its deal.
  const access = await recordAccess(ctx.user)
  if (access.limited && !((note.contact_id && await recordVisible(access, 'contact', note.contact_id)) || (note.deal_id && await recordVisible(access, 'deal', note.deal_id)))) {
    return res.status(404).json({ error: 'Note not found' })
  }
  const isManager = !ctx.user.actualUserId || ctx.user.memberRole === 'admin'
  const isAuthor = note.author_id === ctx.actorId

  if (req.method === 'DELETE') {
    if (!isAuthor && !isManager) return res.status(403).json({ error: 'Only the author can delete this note', code: 'not_author' })
    const { error: delErr } = await db.from('crm_notes').delete().eq('id', id).eq('user_id', ownerId)
    if (delErr) return crmDbError(res, delErr, 'note delete')
    return res.status(200).json({ success: true })
  }

  const b = (req.body || {}) as Record<string, unknown>
  const patch: Record<string, unknown> = {}
  if (typeof b.pinned === 'boolean') patch.pinned = b.pinned
  let added: string[] = []
  if (b.body !== undefined) {
    if (!isAuthor && !isManager) return res.status(403).json({ error: 'Only the author can edit this note', code: 'not_author' })
    const body = typeof b.body === 'string' ? b.body.trim() : ''
    if (!body || body.length > 5000) return res.status(400).json({ error: 'Note text is required (max 5000 characters)', code: 'invalid_body' })
    try {
      const people = await accountPeople(db, ownerId)
      const mentions = parseMentions(body).filter(m => people.some(p => p.id === m))
      added = mentions.filter(m => !(note.mentions || []).includes(m))
      Object.assign(patch, { body, mentions, edited_at: new Date().toISOString() })
      if (added.length) {
        const author = people.find(p => p.id === ctx.actorId)
        let contactName: string | null = null
        if (note.contact_id) {
          const { data: c } = await db.from('contacts').select('name, phone').eq('id', note.contact_id).maybeSingle()
          contactName = c ? c.name || `+${c.phone}` : null
        }
        await notifyMentions({ ownerId, mentioned: added, authorId: ctx.actorId, authorName: author?.name || '', body, contactId: note.contact_id, contactName, dealId: note.deal_id })
      }
    } catch (e) {
      return crmDbError(res, e, 'note mentions')
    }
  }
  if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to update' })
  const { data, error: upErr } = await db.from('crm_notes').update(patch).eq('id', id).eq('user_id', ownerId).select().single()
  if (upErr) return crmDbError(res, upErr, 'note update')
  return res.status(200).json({ note: data })
}
