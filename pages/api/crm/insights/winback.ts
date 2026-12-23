import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf, uuidList } from '@/lib/insights/server'
import { sendWinBack } from '@/lib/insights/winback'
import { getGrowthPlan } from '@/lib/growth/plan'
import { idsInAccess, recordAccess } from '@/lib/governance/scope'

export const config = { maxDuration: 26 }

/**
 * POST /api/crm/insights/winback { contact_ids: [] (≤ 50) }
 * Sends the growth win-back message (and its coupon when enabled) now —
 * one per customer per day. → { results: [{ contact_id, status, code? }], sent, left, stopped }
 * `left`: ids nobody wrote to yet because the time was up (send them again) or
 * because nobody can be reached now (`stopped`: the reason).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'insights', { feature: 'allow_churn_forecast', methods: ['POST'] })
  if (!ctx) return
  try {
    const ids = await idsInAccess(await recordAccess(ctx.user), 'contact', uuidList(bodyOf(req).contact_ids, 50))
    if (!ids.length) return res.status(400).json({ error: 'Choose at least one customer', code: 'no_contacts' })
    const growth = await getGrowthPlan(ctx.ownerId)
    if (!growth.features.allow_auto_campaigns) {
      return res.status(403).json({ error: 'Win-back messages need the automatic campaigns feature.', code: 'plan_feature', feature: 'allow_auto_campaigns', upgrade_required: true })
    }
    const run = await sendWinBack(ctx.ownerId, ids)
    return res.status(200).json({ ...run, sent: run.results.filter(r => r.status === 'sent').length })
  } catch (e) { return ibDbError(res, e, 'insights win-back') }
}
