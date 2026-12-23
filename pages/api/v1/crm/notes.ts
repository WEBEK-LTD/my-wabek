import type { NextApiRequest, NextApiResponse } from 'next'
import { isUuidLike, parseMentions } from '@/lib/crm/core'
import { notifyMentions } from '@/lib/crm/notify'
import { accountPeople, crmDbError, str } from '@/lib/crm/server'
import { v1Crm } from '@/lib/crm/v1'
import { apiRecordAccess, hiddenLink } from '@/lib/governance/scope'

/**
 * GET  /api/v1/crm/notes?contact_id=… | ?deal_id=…  → { notes }   (newest 100)
 * POST /api/v1/crm/notes { contact_id? | deal_id?, body } → 201 { note }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Crm(req, res, ['GET', 'POST'])
  if (!ctx) return
  const { db, ownerId } = ctx
  const access = await apiRecordAccess(ctx.auth)
  const pick = (o: Record<string, unknown>) => ({ contactId: isUuidLike(o.contact_id) ? o.contact_id : null, dealId: isUuidLike(o.deal_id) ? o.deal_id : null })
  const pub = (n: Record<string, unknown>) => ({ id: n.id, contact_id: n.contact_id, deal_id: n.deal_id, author_id: n.author_id, body: n.body, mentions: n.mentions, pinned: n.pinned, created_at: n.created_at, edited_at: n.edited_at })
  if (req.method === 'GET') {
    const { contactId, dealId } = pick({ contact_id: str(req.query.contact_id), deal_id: str(req.query.deal_id) })
    if (!contactId && !dealId) return res.status(400).json({ error: 'contact_id or deal_id required', code: 'invalid_request' })
    if (await hiddenLink(access, contactId ? { contact: contactId } : { deal: dealId })) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    let q = db.from('crm_notes').select('*').eq('user_id', ownerId)
    q = contactId ? q.eq('contact_id', contactId) : q.eq('deal_id', dealId!)
    const { data, error } = await q.order('created_at', { ascending: false }).limit(100)
    if (error) return crmDbError(res, error, 'v1 notes')
    return res.status(200).json({ notes: (data || []).map(pub) })
  }
  const b = (req.body || {}) as Record<string, unknown>
  const { contactId, dealId } = pick(b)
  const body = typeof b.body === 'string' ? b.body.trim() : ''
  if (!body || body.length > 5000) return res.status(400).json({ error: 'body required (max 5000 characters)', code: 'invalid_request' })
  if (!contactId && !dealId) return res.status(400).json({ error: 'contact_id or deal_id required', code: 'invalid_request' })
  try {
    let contactName: string | null = null
    const hidden = await hiddenLink(access, { contact: contactId, deal: dealId })
    if (contactId) {
      const { data: c } = await db.from('contacts').select('name, phone').eq('id', contactId).eq('user_id', ownerId).maybeSingle()
      if (!c || hidden === 'contact') return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
      contactName = c.name || `+${c.phone}`
    }
    if (dealId) {
      const { data: deal } = await db.from('crm_deals').select('id').eq('id', dealId).eq('user_id', ownerId).maybeSingle()
      if (!deal || hidden === 'deal') return res.status(404).json({ error: 'Deal not found', code: 'not_found' })
    }
    const people = await accountPeople(db, ownerId)
    const mentions = parseMentions(body).filter(id => people.some(p => p.id === id))
    const { data, error } = await db.from('crm_notes').insert({ user_id: ownerId, contact_id: contactId, deal_id: dealId, author_id: ctx.actorId, body, mentions }).select().single()
    if (error) return crmDbError(res, error, 'v1 note create')
    if (mentions.length) await notifyMentions({ ownerId, mentioned: mentions, authorId: ctx.actorId || '', authorName: 'API', body, contactId, contactName, dealId })
    return res.status(201).json({ note: pub(data) })
  } catch (e) {
    return crmDbError(res, e, 'v1 note create')
  }
}
