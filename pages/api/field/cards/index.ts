// GET  /api/field/cards?days=30 → cards with stats per rep (views, saves, WhatsApp taps, leads), people, plan usage
// POST /api/field/cards { member_id, full_name, ...profile } → card (+ the rep's tracked WhatsApp link)
import type { NextApiRequest, NextApiResponse } from 'next'
import { cardStats, cardUrl, ensureRepLink, freeSlug, parseCardInput, type CardRow } from '@/lib/field-team/cards'
import { listBranches } from '@/lib/field-team/adapters'
import { HttpError, accountPeople, body, check, planLimitError, requireField, sendError, underLimit } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireField(req, res, 'cards')
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    if (req.method === 'GET') {
      const days = [7, 30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30
      const [cards, people, branches] = await Promise.all([
        db.from('business_cards').select('*').eq('user_id', ownerId).order('created_at'),
        accountPeople(db, ownerId),
        listBranches(db, ownerId),
      ])
      const rows = (check(cards) || []) as CardRow[]
      const visible = ctx.isManager ? rows : rows.filter(c => c.member_id === ctx.actorId)
      // Cards made before the account had a WhatsApp number.
      for (const c of visible) if (!c.wa_link_id && !(c.wa_link_id = await ensureRepLink(db, c, ctx.actorId))) break
      const [stats, { data: links }] = await Promise.all([
        cardStats(db, ownerId, visible, days),
        db.from('crm_wa_links').select('id, code, is_active').eq('user_id', ownerId).eq('channel', 'salesperson'),
      ])
      const linkCode = new Map(((links || []) as { id: string; code: string; is_active: boolean }[]).map(l => [l.id, l]))
      return res.status(200).json({
        cards: visible.map(c => ({ ...c, url: cardUrl(c.slug), wa_code: c.wa_link_id ? linkCode.get(c.wa_link_id)?.code || null : null, stats: stats.get(c.id) })),
        people, branches, days, can_manage: ctx.isManager, me: ctx.actorId,
        plan: { limit: ctx.access.limits.cards, used: rows.length },
      })
    }
    if (req.method === 'POST') {
      const b = body(req)
      const input = parseCardInput(b, false)
      if (!ctx.isManager && input.member_id !== ctx.actorId) throw new HttpError(403, 'not_your_card', 'You can create your own card only')
      const people = await accountPeople(db, ownerId)
      if (!people.some(p => p.id === input.member_id)) throw new HttpError(400, 'invalid_member', 'Choose the team member', { field: 'member_id' })
      const { count } = await db.from('business_cards').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
      if (!underLimit(ctx.access.limits.cards, count || 0)) return res.status(403).json(planLimitError('cards', ctx.access.limits.cards))
      const { data: dup } = await db.from('business_cards').select('id').eq('user_id', ownerId).eq('member_id', input.member_id as string).maybeSingle()
      if (dup) throw new HttpError(409, 'card_exists', 'This team member already has a card')
      const slug = await freeSlug(db, input.full_name as string, (input.slug as string) || null)
      const row = check(await db.from('business_cards').insert({ ...input, slug, user_id: ownerId, created_by: ctx.actorId }).select('*').single()) as CardRow
      const linkId = await ensureRepLink(db, row, ctx.actorId, typeof b.instance_id === 'string' ? b.instance_id : null)
      return res.status(201).json({ card: { ...row, wa_link_id: linkId, url: cardUrl(row.slug) } })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e, 'field/cards')
  }
}
