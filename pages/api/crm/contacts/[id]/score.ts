import type { NextApiRequest, NextApiResponse } from 'next'
import { isUuidLike } from '@/lib/crm/core'
import { loadScoreRules, rescoreContact } from '@/lib/crm/score'
import { crmDbError, ownContact, requireCrm, str } from '@/lib/crm/server'
import { outOfScope } from '@/lib/governance/scope'

/**
 * POST /api/crm/contacts/:id/score — recalculate the lead score now (Pro).
 * → { score, breakdown, signals, rules, updated_at }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  // Reading engagement and storing the score: a view-level action.
  const ctx = await requireCrm(req, res, { write: false, feature: 'allow_lead_scoring' })
  if (!ctx) return
  const id = str(req.query.id)
  if (await outOfScope(ctx.user, 'contact', id)) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
  if (!isUuidLike(id)) return res.status(404).json({ error: 'Contact not found' })
  try {
    const contact = await ownContact(ctx.db, ctx.ownerId, id, 'id, phone, email, lifecycle_stage, opted_out, is_blocked')
    if (!contact) return res.status(404).json({ error: 'Contact not found' })
    const rules = await loadScoreRules(ctx.db, ctx.ownerId)
    const r = await rescoreContact(ctx.db, ctx.ownerId, contact as never, rules)
    return res.status(200).json({ ...r, rules, updated_at: new Date().toISOString() })
  } catch (e) {
    return crmDbError(res, e, 'rescore')
  }
}
