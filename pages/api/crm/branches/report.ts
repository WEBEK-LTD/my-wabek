import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, str } from '@/lib/insights/server'
import { branchReport } from '@/lib/crm-branches/server'
import { branchScope } from '@/lib/crm-branches/scope'
import { getCommerceSettings } from '@/lib/commerce/settings'

// GET /api/crm/branches/report?days=7|30|90 → { days, since, currency, branches: { [branch_id | 'none']: { contacts, open_deals, open_value, won_value, orders, revenue, upcoming, no_shows, past_appointments } } }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_branches', methods: ['GET'] })
  if (!ctx) return
  const days = [7, 30, 90].includes(Number(str(req.query.days))) ? Number(str(req.query.days)) : 30
  try {
    const [scope, settings] = await Promise.all([branchScope(ctx.db, ctx.ownerId, ctx.user), getCommerceSettings(ctx.ownerId, ctx.db).catch(() => null)])
    return res.status(200).json({ ...(await branchReport(ctx.db, ctx.ownerId, scope, days)), currency: settings?.base_currency || 'USD' })
  } catch (e) { return ibDbError(res, e, 'branch report') }
}
