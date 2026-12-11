// Public API — rep business cards with results (#119).
//   GET /api/v1/field/cards?days=30   (crm:read) → cards with views, saves, WhatsApp taps and leads per rep
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireFieldApi } from '@/lib/field-team/v1'
import { cardStats, cardUrl, type CardRow } from '@/lib/field-team/cards'
import { check, sendError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'OPTIONS') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireFieldApi(req, res, 'cards')
  if (!ctx) return
  try {
    const days = [7, 30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30
    const rows = (check(await ctx.db.from('business_cards').select('*').eq('user_id', ctx.ownerId).order('created_at')) || []) as CardRow[]
    const stats = await cardStats(ctx.db, ctx.ownerId, rows, days)
    return res.status(200).json({
      days,
      cards: rows.map(c => ({
        id: c.id, member_id: c.member_id, slug: c.slug, url: cardUrl(c.slug), full_name: c.full_name, job_title: c.job_title, branch: c.branch_label, is_active: c.is_active,
        stats: stats.get(c.id),
      })),
    })
  } catch (e) {
    return sendError(res, e, 'v1/field/cards')
  }
}
