import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf } from '@/lib/insights/server'
import { getType, importRecords } from '@/lib/crm-objects/server'
import { importBody } from '@/lib/import-rows'
import { recordAccess } from '@/lib/governance/scope'

export const config = { api: { bodyParser: { sizeLimit: '2mb' } }, maxDuration: 26 }

// POST /api/crm/objects/:key/import { csv } | { rows, first_row?, import_key? } — columns = field keys or labels; an external_id
// column upserts. At most 5,000 rows per request; the dashboard sends a file in parts: first_row is the place of the part in the
// file and import_key the SHA-256 of the file (a row of it is never added twice). → { created, updated, skipped: [{ row, error, field? }], left_out? }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_custom_objects', methods: ['POST'] })
  if (!ctx) return
  const { rows, firstRow, importKey, leftOut } = importBody(bodyOf(req))
  if (!rows.length) return res.status(400).json({ error: 'No rows to import', code: 'empty' })
  try {
    const type = await getType(ctx.db, ctx.ownerId, String(req.query.key || ''))
    if (!type) return res.status(404).json({ error: 'Not found' })
    const result = await importRecords(ctx.db, ctx.ownerId, ctx.actorId, type, rows, await recordAccess(ctx.user), { firstRow, importKey })
    return res.status(200).json(leftOut ? { ...result, left_out: leftOut } : result)
  } catch (e) { return ibDbError(res, e, 'object import') }
}
