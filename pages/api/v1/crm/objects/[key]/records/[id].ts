import { withIbApi, publicRecord } from '@/lib/insights/v1'
import { isUuid } from '@/lib/insights/server'
import { getRecord, getType, objectErrorStatus, updateRecord } from '@/lib/crm-objects/server'
import { apiRecordAccess } from '@/lib/governance/scope'

// GET / PATCH { values?, contact_id?, company_id?, deal_id? } / DELETE  /api/v1/crm/objects/:key/records/:id
export default withIbApi('b2b', 'allow_custom_objects', ['GET', 'PATCH', 'DELETE'], async (req, res, ctx) => {
  const id = String(req.query.id || '')
  const type = await getType(ctx.db, ctx.ownerId, String(req.query.key || ''))
  if (!type || !isUuid(id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  const access = await apiRecordAccess(ctx.auth)
  if (req.method === 'PATCH') {
    try { return res.status(200).json({ record: publicRecord(await updateRecord(ctx.db, ctx.ownerId, type, id, ctx.body, access) as Record<string, unknown>) }) } catch (e) {
      const m = objectErrorStatus(e); if (m) return res.status(m.status).json(m.body); throw e
    }
  }
  const record = await getRecord(ctx.db, ctx.ownerId, type, id, access)
  if (!record) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  if (req.method === 'GET') return res.status(200).json({ record: publicRecord(record as Record<string, unknown>) })
  const { data, error } = await ctx.db.from('crm_object_records').delete().eq('user_id', ctx.ownerId).eq('type_id', type.id).eq('id', id).select('id').maybeSingle()
  if (error) throw error
  return data ? res.status(200).json({ ok: true }) : res.status(404).json({ error: 'Not found', code: 'not_found' })
})
