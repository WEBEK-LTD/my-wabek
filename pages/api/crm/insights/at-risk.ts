import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf, uuidList } from '@/lib/insights/server'
import { setLifecycle } from '@/lib/crm/server'
import { idsInAccess, recordAccess } from '@/lib/governance/scope'

// POST /api/crm/insights/at-risk { contact_ids: [] (≤ 200) } → { changed } — lifecycle stage → at_risk (with history).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'insights', { feature: 'allow_churn_forecast', methods: ['POST'] })
  if (!ctx) return
  try {
    const ids = await idsInAccess(await recordAccess(ctx.user), 'contact', uuidList(bodyOf(req).contact_ids, 200))
    if (!ids.length) return res.status(400).json({ error: 'Choose at least one customer', code: 'no_contacts' })
    const changed = await setLifecycle(ctx.db, ctx.ownerId, ids, 'at_risk', ctx.actorId, ids.length > 1 ? 'bulk' : 'manual')
    return res.status(200).json({ changed })
  } catch (e) { return ibDbError(res, e, 'insights at-risk') }
}
