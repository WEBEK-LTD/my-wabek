import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf, paging, str, isUuid } from '@/lib/insights/server'
import { createRecord, getType, listRecords, objectErrorStatus } from '@/lib/crm-objects/server'
import { recordAccess } from '@/lib/governance/scope'

/**
 * GET  /api/crm/objects/:key/records?search&contact&company&deal&page&limit (≤ 200) → { type, records, total, page, limit }
 * POST /api/crm/objects/:key/records { values: { field: value }, contact_id?, company_id?, deal_id?, external_id? } → 201 { record }
 *      (external_id upserts) | 400 invalid_values { errors: [{ field, error }] }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_custom_objects', methods: ['GET', 'POST'] })
  if (!ctx) return
  try {
    const type = await getType(ctx.db, ctx.ownerId, String(req.query.key || ''))
    if (!type) return res.status(404).json({ error: 'Not found' })
    const access = await recordAccess(ctx.user)
    if (req.method === 'GET') {
      const q = req.query as Record<string, unknown>
      const { page, limit, from, to } = paging(q, 50, 200)
      const id = (k: string) => (isUuid(str(q[k])) ? str(q[k]) : undefined)
      const out = await listRecords(ctx.db, ctx.ownerId, type, { search: str(q.search), contact: id('contact'), company: id('company'), deal: id('deal'), from, to }, access)
      return res.status(200).json({ type, ...out, page, limit })
    }
    return res.status(201).json({ record: await createRecord(ctx.db, ctx.ownerId, ctx.actorId, type, bodyOf(req), access) })
  } catch (e) {
    const m = objectErrorStatus(e)
    if (m) return res.status(m.status).json(m.body)
    return ibDbError(res, e, 'object records')
  }
}
