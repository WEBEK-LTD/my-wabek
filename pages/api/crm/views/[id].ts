import type { NextApiRequest, NextApiResponse } from 'next'
import { VIEW_SORTS, isUuidLike, parseCrmFilter } from '@/lib/crm/core'
import { crmDbError, requireCrm, str } from '@/lib/crm/server'

/** PATCH /api/crm/views/:id { name?, filters?, sort? } · DELETE /api/crm/views/:id */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PATCH' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res)
  if (!ctx) return
  const id = str(req.query.id)
  if (!isUuidLike(id)) return res.status(404).json({ error: 'View not found' })
  if (req.method === 'DELETE') {
    const { error, count } = await ctx.db.from('crm_saved_views').delete({ count: 'exact' }).eq('id', id).eq('user_id', ctx.ownerId)
    if (error) return crmDbError(res, error, 'view delete')
    if (!count) return res.status(404).json({ error: 'View not found' })
    return res.status(200).json({ success: true })
  }
  const b = (req.body || {}) as Record<string, unknown>
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (b.name !== undefined) {
    const name = typeof b.name === 'string' ? b.name.trim().slice(0, 60) : ''
    if (!name) return res.status(400).json({ error: 'Name is required', code: 'invalid_name' })
    patch.name = name
  }
  if (b.filters !== undefined) patch.filters = parseCrmFilter((b.filters && typeof b.filters === 'object' ? b.filters : {}) as Record<string, unknown>)
  if (b.sort !== undefined) patch.sort = (VIEW_SORTS as readonly unknown[]).includes(b.sort) ? b.sort : 'created_desc'
  const { data, error } = await ctx.db.from('crm_saved_views').update(patch).eq('id', id).eq('user_id', ctx.ownerId).select().maybeSingle()
  if (error) return crmDbError(res, error, 'view update')
  if (!data) return res.status(404).json({ error: 'View not found' })
  return res.status(200).json({ view: data })
}
