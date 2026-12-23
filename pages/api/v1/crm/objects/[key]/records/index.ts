import { withIbApi, publicRecord } from '@/lib/insights/v1'
import { isUuid, paging, str } from '@/lib/insights/server'
import { createRecord, getType, listRecords, objectErrorStatus } from '@/lib/crm-objects/server'
import { apiRecordAccess } from '@/lib/governance/scope'

// GET  /api/v1/crm/objects/:key/records?search&contact_id&company_id&deal_id&page&limit (crm:read) → { records, total, page, limit }
// POST /api/v1/crm/objects/:key/records (crm:write) { values*, contact_id?, company_id?, deal_id?, external_id? } → 201 { record }
//      (external_id upserts) | 400 invalid_values { errors: [{ field, error }] }
export default withIbApi('b2b', 'allow_custom_objects', ['GET', 'POST'], async (req, res, ctx) => {
  const type = await getType(ctx.db, ctx.ownerId, String(req.query.key || ''))
  if (!type) return res.status(404).json({ error: 'Object not found', code: 'not_found' })
  const access = await apiRecordAccess(ctx.auth)
  if (req.method === 'GET') {
    const q = req.query as Record<string, unknown>
    const { page, limit, from, to } = paging(q, 50, 200)
    const id = (k: string) => (isUuid(str(q[k])) ? str(q[k]) : undefined)
    const out = await listRecords(ctx.db, ctx.ownerId, type, { search: str(q.search), contact: id('contact_id'), company: id('company_id'), deal: id('deal_id'), from, to }, access)
    return res.status(200).json({ records: out.records.map(r => publicRecord(r as Record<string, unknown>)), total: out.total, page, limit })
  }
  try { return res.status(201).json({ record: publicRecord(await createRecord(ctx.db, ctx.ownerId, ctx.actorId, type, ctx.body, access) as Record<string, unknown>) }) } catch (e) {
    const m = objectErrorStatus(e); if (m) return res.status(m.status).json(m.body); throw e
  }
})
