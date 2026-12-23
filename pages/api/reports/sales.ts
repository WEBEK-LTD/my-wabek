import type { NextApiRequest, NextApiResponse } from 'next'
import { allow, accountTz, requireReports, sendError } from '@/lib/reports/server'
import { buildSalesReport } from '@/lib/reports/data'
import { recordAccess } from '@/lib/governance/scope'
import { compareFromQuery, filtersFromQuery, granularityFromQuery, rangeFromQuery } from '@/lib/reports/api'

/**
 * GET /api/reports/sales?preset=30d | from&to, compare=none|previous|year, granularity=day|week|month,
 *     pipeline_id, owner_id*, source*        (* advanced reports)
 * Pipeline value and weighted forecast, win rate, lost reasons, revenue by period
 * (Starter+); stage conversion and velocity, revenue by source / owner / product,
 * agent performance (allow_advanced_reports).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET'])) return
  const ctx = await requireReports(req, res, 'sales')
  if (!ctx) return
  try {
    const tz = await accountTz(ctx.db, ctx.ownerId)
    const report = await buildSalesReport(ctx.db, ctx.ownerId, {
      range: rangeFromQuery(req, tz), compare: compareFromQuery(req), granularity: granularityFromQuery(req),
      filters: filtersFromQuery(req, ctx.access.advanced), advanced: ctx.access.advanced,
      access: await recordAccess(ctx.user),
    })
    res.setHeader('Cache-Control', 'private, max-age=30')
    return res.status(200).json({ report, access: { advanced: ctx.access.advanced, dashboards: ctx.access.dashboards, goals: ctx.access.goals, bi: ctx.access.bi } })
  } catch (e) { return sendError(res, e) }
}
