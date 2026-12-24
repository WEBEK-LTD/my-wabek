import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Auth } from '@/lib/reports/api-v1'
import { datasetRows } from '@/lib/reports/bi-data'
import { DATASETS, datasetDef, lookerSchema, odataMetadata, odataPage, odataService, toCsv, type DatasetKey } from '@/lib/reports/core/bi'
import { accountTz, sendError } from '@/lib/reports/server'
import { qs, rangeFromQuery } from '@/lib/reports/api'
import { appBaseUrl } from '@/lib/email'

/**
 * Read-only reporting feeds for BI tools (Looker Studio, Power BI, Excel …).
 *   GET /api/v1/reports                                 datasets and their columns
 *   GET /api/v1/reports/:dataset?from&to&format=json|csv
 *   GET /api/v1/reports/odata                           OData v4 service document
 *   GET /api/v1/reports/odata/$metadata                 CSDL
 *   GET /api/v1/reports/odata/:dataset?from&to&$top&$skip
 * Dates: YYYY-MM-DD in the account time zone (default: last 30 days, max 731 days).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Auth(req, res)
  if (!ctx) return
  const path = ([] as string[]).concat(req.query.path || [])
  try {
    if (!path.length) {
      return res.status(200).json({ datasets: DATASETS.map(d => ({ key: d.key, label: d.label, description: d.description, dated: d.dated, columns: d.columns })) })
    }
    const tz = await accountTz(ctx.db, ctx.userId)
    const range = rangeFromQuery(req, tz)
    if (path[0] === 'odata') {
      const base = `${appBaseUrl()}/api/v1/reports/odata`
      res.setHeader('OData-Version', '4.0')
      if (path.length === 1) return res.status(200).json(odataService(base))
      if (path[1] === '$metadata') { res.setHeader('Content-Type', 'application/xml; charset=utf-8'); return res.status(200).send(odataMetadata()) }
      const def = datasetDef(path[1])
      if (!def || path.length > 2) return res.status(404).json({ error: { code: 'not_found', message: 'Unknown entity set' } })
      const { rows } = await datasetRows(ctx.db, ctx.userId, def.key as DatasetKey, range, ctx.records)
      const extra = `${qs(req, 'from') ? `&from=${encodeURIComponent(range.from)}` : ''}${qs(req, 'to') ? `&to=${encodeURIComponent(range.to)}` : ''}`
      return res.status(200).json(odataPage(base, def.key, rows, { top: qs(req, '$top'), skip: qs(req, '$skip') }, extra))
    }
    const def = datasetDef(path[0])
    if (!def || path.length > 1) return res.status(404).json({ error: 'Unknown dataset', code: 'not_found' })
    const { rows, currency, timezone } = await datasetRows(ctx.db, ctx.userId, def.key as DatasetKey, range, ctx.records)
    if (qs(req, 'format') === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', `inline; filename="${def.key}-${range.from}_${range.to}.csv"`)
      return res.status(200).send(toCsv(def.columns, rows))
    }
    return res.status(200).json({ dataset: def.key, range, currency, timezone, schema: lookerSchema(def), columns: def.columns, rows })
  } catch (e) { return sendError(res, e) }
}
