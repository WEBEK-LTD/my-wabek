import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf } from '@/lib/insights/server'
import { getType, objectErrorStatus, updateType } from '@/lib/crm-objects/server'

/**
 * GET    /api/crm/objects/:key → { type }
 * PATCH  /api/crm/objects/:key { label?, label_plural?, icon?, description?, fields?, primary_field?, relations? } → { type }
 *        (removing a field keeps its stored values; they are hidden until a field with the same name and type is added,
 *        or one with the same key)
 * DELETE /api/crm/objects/:key → { ok } (deletes its records)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_custom_objects', methods: ['GET', 'PATCH', 'DELETE'] })
  if (!ctx) return
  const key = String(req.query.key || '')
  try {
    if (req.method === 'GET') {
      const type = await getType(ctx.db, ctx.ownerId, key)
      return type ? res.status(200).json({ type }) : res.status(404).json({ error: 'Not found' })
    }
    if (req.method === 'PATCH') return res.status(200).json({ type: await updateType(ctx.db, ctx.ownerId, key, bodyOf(req)) })
    const { data, error } = await ctx.db.from('crm_object_types').delete().eq('user_id', ctx.ownerId).eq('key', key).select('id').maybeSingle()
    if (error) throw error
    return data ? res.status(200).json({ ok: true }) : res.status(404).json({ error: 'Not found' })
  } catch (e) {
    const m = objectErrorStatus(e)
    if (m) return res.status(m.status).json(m.body)
    return ibDbError(res, e, 'object type')
  }
}
