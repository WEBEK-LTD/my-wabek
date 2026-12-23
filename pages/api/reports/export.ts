import type { NextApiRequest, NextApiResponse } from 'next'
import { allow, accountTz, requireReports, sendError } from '@/lib/reports/server'
import { buildSalesReport } from '@/lib/reports/data'
import { recordAccess } from '@/lib/governance/scope'
import { compareFromQuery, filtersFromQuery, granularityFromQuery, qs, rangeFromQuery } from '@/lib/reports/api'
import { BASIC_SECTIONS, EXPORT_SECTIONS, reportXlsx, sectionCsv, type ExportSection } from '@/lib/reports/export'

/**
 * GET /api/reports/export?format=csv&section=<section>&… (same filters as /api/reports/sales)
 * GET /api/reports/export?format=xlsx&…  every section in one workbook (advanced reports)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET'])) return
  const ctx = await requireReports(req, res, 'sales')
  if (!ctx) return
  const format = qs(req, 'format') === 'xlsx' ? 'xlsx' : 'csv'
  const section = qs(req, 'section') as ExportSection
  const advanced = ctx.access.advanced
  if (format === 'xlsx' && !advanced) return res.status(403).json({ error: 'Your plan does not include this feature', code: 'plan_feature', feature: 'allow_advanced_reports', upgrade_required: true })
  if (format === 'csv' && !(EXPORT_SECTIONS as readonly string[]).includes(section)) return res.status(400).json({ error: 'Unknown section', code: 'invalid_section' })
  if (format === 'csv' && !advanced && !BASIC_SECTIONS.includes(section)) return res.status(403).json({ error: 'Your plan does not include this feature', code: 'plan_feature', feature: 'allow_advanced_reports', upgrade_required: true })
  try {
    const tz = await accountTz(ctx.db, ctx.ownerId)
    const report = await buildSalesReport(ctx.db, ctx.ownerId, {
      range: rangeFromQuery(req, tz), compare: compareFromQuery(req), granularity: granularityFromQuery(req),
      filters: filtersFromQuery(req, advanced), advanced, access: await recordAccess(ctx.user),
    })
    const stamp = `${report.range.from}_${report.range.to}`
    if (format === 'xlsx') {
      const buf = await reportXlsx(report, EXPORT_SECTIONS)
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      res.setHeader('Content-Disposition', `attachment; filename="wabek-sales-report-${stamp}.xlsx"`)
      return res.status(200).send(buf)
    }
    const csv = sectionCsv(report, section)
    if (csv === null) return res.status(404).json({ error: 'No data for this section', code: 'no_section' })
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="wabek-${section.replace(/_/g, '-')}-${stamp}.csv"`)
    return res.status(200).send(csv)
  } catch (e) { return sendError(res, e) }
}
