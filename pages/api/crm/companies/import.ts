import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf } from '@/lib/insights/server'
import { importCompanies } from '@/lib/crm-companies/server'
import { parseCsv } from '@/lib/crm-companies/core'

export const config = { api: { bodyParser: { sizeLimit: '2mb' } }, maxDuration: 26 }

/**
 * POST /api/crm/companies/import { csv: "Company,Website,…" } | { rows: [{ name, domain, … }] }
 * Upsert by domain (else by exact name). Headers in en / ar / fr / tr.
 * → { created, updated, skipped: [{ row, error }] }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_companies', methods: ['POST'] })
  if (!ctx) return
  const b = bodyOf(req)
  const fromCsv = typeof b.csv === 'string'
  const rows = fromCsv ? parseCsv(b.csv as string, 5000) : Array.isArray(b.rows) ? (b.rows as Array<Record<string, unknown>>).slice(0, 5000) : []
  if (!rows.length) return res.status(400).json({ error: 'No rows to import', code: 'empty' })
  try {
    return res.status(200).json(await importCompanies(ctx.db, ctx.ownerId, ctx.actorId, ctx.plan, rows, { mapHeaders: fromCsv }))
  } catch (e) { return ibDbError(res, e, 'companies import') }
}
