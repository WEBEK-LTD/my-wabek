import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf } from '@/lib/insights/server'
import { getType, importRecords } from '@/lib/crm-objects/server'
import { parseCsv } from '@/lib/crm-companies/core'
import { recordAccess } from '@/lib/governance/scope'

export const config = { api: { bodyParser: { sizeLimit: '2mb' } }, maxDuration: 26 }

// POST /api/crm/objects/:key/import { csv } — columns = field keys or labels; an external_id column upserts. → { created, updated, skipped }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_custom_objects', methods: ['POST'] })
  if (!ctx) return
  const b = bodyOf(req)
  const rows = typeof b.csv === 'string' ? parseCsv(b.csv, 5000) : Array.isArray(b.rows) ? (b.rows as Array<Record<string, unknown>>) : []
  if (!rows.length) return res.status(400).json({ error: 'No rows to import', code: 'empty' })
  try {
    const type = await getType(ctx.db, ctx.ownerId, String(req.query.key || ''))
    if (!type) return res.status(404).json({ error: 'Not found' })
    return res.status(200).json(await importRecords(ctx.db, ctx.ownerId, ctx.actorId, type, rows, await recordAccess(ctx.user)))
  } catch (e) { return ibDbError(res, e, 'object import') }
}
