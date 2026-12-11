import type { NextApiRequest, NextApiResponse } from 'next'
import { isUuidLike, sanitizeFieldDefinition } from '@/lib/crm/core'
import { crmDbError, requireCrm, str } from '@/lib/crm/server'

/**
 * PATCH  /api/crm/fields/:id { label?, type?, options?, currency?, position? } — the key never changes.
 * DELETE /api/crm/fields/:id — removes the definition only; values stay on contacts as plain custom fields.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PATCH' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res)
  if (!ctx) return
  const id = str(req.query.id)
  if (!isUuidLike(id)) return res.status(404).json({ error: 'Field not found' })
  const { data: cur, error } = await ctx.db.from('crm_field_definitions').select('*').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
  if (error) return crmDbError(res, error, 'field load')
  if (!cur) return res.status(404).json({ error: 'Field not found' })
  if (req.method === 'DELETE') {
    const { error: dErr } = await ctx.db.from('crm_field_definitions').delete().eq('id', id).eq('user_id', ctx.ownerId)
    if (dErr) return crmDbError(res, dErr, 'field delete')
    return res.status(200).json({ success: true })
  }
  const b = (req.body || {}) as Record<string, unknown>
  const r = sanitizeFieldDefinition({ ...cur, ...b, key: cur.key })
  if (!r.ok) return res.status(400).json({ error: 'Invalid field', code: r.error })
  const patch: Record<string, unknown> = { label: r.def.label, type: r.def.type, options: r.def.options, currency: r.def.currency, updated_at: new Date().toISOString() }
  if (typeof b.position === 'number' && Number.isFinite(b.position)) patch.position = Math.max(0, Math.min(1000, Math.round(b.position)))
  const { data, error: uErr } = await ctx.db.from('crm_field_definitions').update(patch).eq('id', id).eq('user_id', ctx.ownerId).select().single()
  if (uErr) return crmDbError(res, uErr, 'field update')
  return res.status(200).json({ field: data })
}
