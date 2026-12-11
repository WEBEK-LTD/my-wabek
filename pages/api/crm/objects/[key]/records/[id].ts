import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf, isUuid } from '@/lib/insights/server'
import { RECORD_COLUMNS, getType, objectErrorStatus, updateRecord } from '@/lib/crm-objects/server'

// GET / PATCH { values?, contact_id?, company_id?, deal_id? } / DELETE  /api/crm/objects/:key/records/:id
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_custom_objects', methods: ['GET', 'PATCH', 'DELETE'] })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const type = await getType(ctx.db, ctx.ownerId, String(req.query.key || ''))
    if (!type) return res.status(404).json({ error: 'Not found' })
    if (req.method === 'GET') {
      const { data, error } = await ctx.db.from('crm_object_records').select(RECORD_COLUMNS).eq('user_id', ctx.ownerId).eq('type_id', type.id).eq('id', id).maybeSingle()
      if (error) throw error
      return data ? res.status(200).json({ type, record: data }) : res.status(404).json({ error: 'Not found' })
    }
    if (req.method === 'PATCH') return res.status(200).json({ record: await updateRecord(ctx.db, ctx.ownerId, type, id, bodyOf(req)) })
    const { data, error } = await ctx.db.from('crm_object_records').delete().eq('user_id', ctx.ownerId).eq('type_id', type.id).eq('id', id).select('id').maybeSingle()
    if (error) throw error
    return data ? res.status(200).json({ ok: true }) : res.status(404).json({ error: 'Not found' })
  } catch (e) {
    const m = objectErrorStatus(e)
    if (m) return res.status(m.status).json(m.body)
    return ibDbError(res, e, 'object record')
  }
}
