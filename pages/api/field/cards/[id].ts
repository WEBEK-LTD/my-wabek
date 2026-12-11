// PATCH  /api/field/cards/:id { ...profile, slug?, is_active? } — a rep may edit their own card, managers any
// DELETE /api/field/cards/:id (managers)
import type { NextApiRequest, NextApiResponse } from 'next'
import { cardUrl, ensureRepLink, freeSlug, parseCardInput, type CardRow } from '@/lib/field-team/cards'
import { HttpError, body, check, isUuid, requireField, sendError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireField(req, res, 'cards')
  if (!ctx) return
  const { db, ownerId } = ctx
  const id = String(req.query.id || '')
  try {
    if (!isUuid(id)) throw new HttpError(404, 'not_found', 'Card not found')
    const card = check(await db.from('business_cards').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle()) as CardRow | null
    if (!card) throw new HttpError(404, 'not_found', 'Card not found')
    if (!ctx.isManager && card.member_id !== ctx.actorId) throw new HttpError(403, 'not_your_card', 'This card belongs to another team member')
    if (req.method === 'DELETE') {
      if (!ctx.isManager) throw new HttpError(403, 'not_your_card', 'Only a manager can delete cards')
      check(await db.from('business_cards').delete().eq('id', id).eq('user_id', ownerId))
      if (card.wa_link_id) await db.from('crm_wa_links').update({ is_active: false }).eq('id', card.wa_link_id).eq('user_id', ownerId)
      return res.status(200).json({ ok: true })
    }
    if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' })
    const b = body(req)
    const patch = parseCardInput(b, true)
    delete patch.member_id
    if (patch.slug && patch.slug !== card.slug) patch.slug = await freeSlug(db, String(patch.full_name || card.full_name), String(patch.slug), id)
    const row = check(await db.from('business_cards').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', ownerId).select('*').single()) as CardRow
    if (row.wa_link_id && typeof patch.is_active === 'boolean') await db.from('crm_wa_links').update({ is_active: patch.is_active }).eq('id', row.wa_link_id).eq('user_id', ownerId)
    const linkId = row.wa_link_id || (b.create_link === true ? await ensureRepLink(db, row, ctx.actorId) : null)
    return res.status(200).json({ card: { ...row, wa_link_id: linkId, url: cardUrl(row.slug) } })
  } catch (e) {
    return sendError(res, e, 'field/cards')
  }
}
