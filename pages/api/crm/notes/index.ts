import type { NextApiRequest, NextApiResponse } from 'next'
import { isUuidLike, parseMentions } from '@/lib/crm/core'
import { notifyMentions } from '@/lib/crm/notify'
import { accountPeople, crmDbError, ownContact, requireCrm, str } from '@/lib/crm/server'
import { hiddenLink, recordAccess } from '@/lib/governance/scope'

/**
 * GET  /api/crm/notes?contact_id=… | ?deal_id=…  (&before=ISO) → { notes, next_before }
 * POST /api/crm/notes { contact_id? , deal_id?, body, pinned? } → { note }
 *   Mentions are written inline as @[Name](user-id); mentioned team members
 *   get a bell notification and a push on their phone.
 */
const PAGE = 50

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res)
  if (!ctx) return
  const { db, ownerId } = ctx
  const access = await recordAccess(ctx.user)

  if (req.method === 'GET') {
    const contactId = str(req.query.contact_id)
    const dealId = str(req.query.deal_id)
    if (!isUuidLike(contactId) && !isUuidLike(dealId)) return res.status(400).json({ error: 'contact_id or deal_id required' })
    if (await hiddenLink(access, isUuidLike(contactId) ? { contact: contactId } : { deal: dealId })) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    let q = db.from('crm_notes').select('*').eq('user_id', ownerId)
    q = isUuidLike(contactId) ? q.eq('contact_id', contactId) : q.eq('deal_id', dealId)
    const before = str(req.query.before)
    if (before && !Number.isNaN(Date.parse(before))) q = q.lt('created_at', new Date(before).toISOString())
    const { data, error } = await q.order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(PAGE)
    if (error) return crmDbError(res, error, 'notes list')
    const notes = data || []
    return res.status(200).json({ notes, next_before: notes.length === PAGE ? notes[notes.length - 1].created_at : null })
  }

  const b = (req.body || {}) as Record<string, unknown>
  const body = typeof b.body === 'string' ? b.body.trim() : ''
  if (!body || body.length > 5000) return res.status(400).json({ error: 'Note text is required (max 5000 characters)', code: 'invalid_body' })
  const contactId = isUuidLike(b.contact_id) ? b.contact_id : null
  const dealId = isUuidLike(b.deal_id) ? b.deal_id : null
  if (!contactId && !dealId) return res.status(400).json({ error: 'contact_id or deal_id required' })
  try {
    let contactName: string | null = null
    const hidden = await hiddenLink(access, { contact: contactId, deal: dealId })
    if (contactId) {
      const c = await ownContact(db, ownerId, contactId, 'id, name, phone')
      if (!c || hidden === 'contact') return res.status(404).json({ error: 'Contact not found' })
      contactName = (c.name as string) || `+${c.phone}`
    }
    if (dealId) {
      const { data: deal } = await db.from('crm_deals').select('id').eq('id', dealId).eq('user_id', ownerId).maybeSingle()
      if (!deal || hidden === 'deal') return res.status(404).json({ error: 'Deal not found', code: 'not_found' })
    }
    const people = await accountPeople(db, ownerId)
    const mentions = parseMentions(body).filter(id => people.some(p => p.id === id))
    const { data: note, error } = await db.from('crm_notes').insert({
      user_id: ownerId, contact_id: contactId, deal_id: dealId, author_id: ctx.actorId, body, mentions, pinned: b.pinned === true,
    }).select().single()
    if (error) return crmDbError(res, error, 'note create')
    if (mentions.length) {
      const author = people.find(p => p.id === ctx.actorId)
      await notifyMentions({ ownerId, mentioned: mentions, authorId: ctx.actorId, authorName: author?.name || '', body, contactId, contactName, dealId })
    }
    return res.status(201).json({ note })
  } catch (e) {
    return crmDbError(res, e, 'note create')
  }
}
