import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf } from '@/lib/insights/server'
import { importCompanies } from '@/lib/crm-companies/server'
import { importBody } from '@/lib/import-rows'

export const config = { api: { bodyParser: { sizeLimit: '2mb' } }, maxDuration: 26 }

/**
 * POST /api/crm/companies/import { csv: "Company,Website,…" } | { rows: [{ name, domain, … }], first_row? }
 * Upsert by domain (else by exact name). Headers in en / ar / fr / tr. At most 5,000 rows per
 * request; the dashboard sends a file in parts, first_row is the place of a part in it.
 * → { created, updated, skipped: [{ row, error }], left_out? }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_companies', methods: ['POST'] })
  if (!ctx) return
  const { rows, fromCsv, firstRow, leftOut } = importBody(bodyOf(req))
  if (!rows.length) return res.status(400).json({ error: 'No rows to import', code: 'empty' })
  try {
    const result = await importCompanies(ctx.db, ctx.ownerId, ctx.actorId, ctx.plan, rows, { mapHeaders: fromCsv, firstRow })
    return res.status(200).json(leftOut ? { ...result, left_out: leftOut } : result)
  } catch (e) { return ibDbError(res, e, 'companies import') }
}
