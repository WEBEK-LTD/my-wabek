import type { NextApiRequest, NextApiResponse } from 'next'
import { sanitizeFieldDefinition } from '@/lib/crm/core'
import { underLimit } from '@/lib/crm/contacts-plan'
import { crmDbError, requireCrm } from '@/lib/crm/server'

/**
 * GET  /api/crm/fields → { fields, limit, used_keys }
 *   used_keys: custom-field keys found on contacts that have no definition yet
 *   (from imports / the contact editor), so they can be given a type.
 * POST /api/crm/fields { key, label, type, options?, currency? } → { field }
 *   plan: max_crm_custom_fields. Values stay in contacts.variables[key].
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res)
  if (!ctx) return
  const { db, ownerId } = ctx
  if (req.method === 'GET') {
    const [defs, sample] = await Promise.all([
      db.from('crm_field_definitions').select('*').eq('user_id', ownerId).order('position').order('created_at'),
      db.from('contacts').select('variables').eq('user_id', ownerId).not('variables', 'eq', '{}').order('created_at', { ascending: false }).limit(500),
    ])
    if (defs.error) return crmDbError(res, defs.error, 'fields list')
    const known = new Set((defs.data || []).map(d => d.key as string))
    const used = new Set<string>()
    for (const r of sample.data || []) {
      const v = r.variables
      if (v && typeof v === 'object' && !Array.isArray(v)) for (const k of Object.keys(v)) if (!known.has(k)) used.add(k)
    }
    return res.status(200).json({ fields: defs.data || [], limit: ctx.plan.max_crm_custom_fields, used_keys: Array.from(used).sort().slice(0, 100) })
  }
  const r = sanitizeFieldDefinition(req.body)
  if (!r.ok) return res.status(400).json({ error: 'Invalid field', code: r.error })
  const { count, error: cErr } = await db.from('crm_field_definitions').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
  if (cErr) return crmDbError(res, cErr, 'fields count')
  if (!underLimit(count || 0, ctx.plan.max_crm_custom_fields)) {
    return res.status(403).json({ error: 'Custom fields limit reached for your plan. Upgrade to add more.', code: 'plan_limit', upgrade_required: true, limit: ctx.plan.max_crm_custom_fields })
  }
  const { data, error } = await db.from('crm_field_definitions').insert({ user_id: ownerId, ...r.def, position: count || 0 }).select().single()
  if (error) {
    if ((error as { code?: string }).code === '23505') return res.status(409).json({ error: 'A field with this key already exists', code: 'duplicate_key' })
    return crmDbError(res, error, 'field create')
  }
  return res.status(201).json({ field: data })
}
