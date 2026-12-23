import type { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { FIELD_KEY_RE, isContactSource, isLifecycleStage, isUuidLike, normalizeFieldValue } from '@/lib/crm/core'
import { recordContactSource } from '@/lib/crm/source'
import { crmDbError, isAccountPerson, setLifecycle, str } from '@/lib/crm/server'
import { publicContact, v1Crm } from '@/lib/crm/v1'
import { apiRecordScope, rowInScope, SCOPE_COLUMNS } from '@/lib/governance/scope'

/**
 * GET   /api/v1/crm/contacts/:idOrPhone → { contact, fields }
 * PATCH /api/v1/crm/contacts/:idOrPhone
 *   { lifecycle_stage?, owner_id?, fields?: { key: value|null }, source?, source_detail? }
 *   source is first touch: it is only stored when the contact has none yet.
 */
const schema = z.object({
  lifecycle_stage: z.string().refine(isLifecycleStage, 'invalid stage').optional(),
  owner_id: z.string().uuid().nullable().optional(),
  fields: z.record(z.union([z.string().max(1000), z.number(), z.null()])).optional(),
  source: z.string().refine(isContactSource, 'invalid source').optional(),
  source_detail: z.record(z.unknown()).optional(),
})

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Crm(req, res, ['GET', 'PATCH'])
  if (!ctx) return
  const { db, ownerId } = ctx
  const key = str(req.query.id)
  const phone = key.replace(/\D/g, '')
  let q = db.from('contacts').select('*').eq('user_id', ownerId)
  q = isUuidLike(key) ? q.eq('id', key) : q.eq('phone', phone)
  if (!isUuidLike(key) && (phone.length < 5 || phone.length > 20)) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
  const { data: contact, error } = await q.maybeSingle()
  if (error) return crmDbError(res, error, 'v1 contact')
  if (!contact) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
  if (!rowInScope(await apiRecordScope(ctx.auth), contact, SCOPE_COLUMNS.contact)) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })

  const { data: defs, error: dErr } = await db.from('crm_field_definitions').select('key, label, type, options, currency').eq('user_id', ownerId).order('position')
  if (dErr) return crmDbError(res, dErr, 'v1 fields')
  if (req.method === 'GET') return res.status(200).json({ contact: publicContact(contact), fields: defs || [] })

  const parsed = schema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json({ error: 'Invalid data', code: 'invalid_request', details: parsed.error.errors })
  const b = parsed.data
  try {
    const patch: Record<string, unknown> = {}
    if (b.owner_id !== undefined) {
      if (b.owner_id && b.owner_id !== contact.owner_id && !(await isAccountPerson(db, ownerId, b.owner_id))) return res.status(400).json({ error: 'Invalid owner_id', code: 'invalid_owner' })
      patch.owner_id = b.owner_id
    }
    if (b.fields) {
      const byKey = new Map((defs || []).map(d => [d.key as string, d]))
      const vars: Record<string, unknown> = { ...(contact.variables || {}) }
      const errors: Record<string, string> = {}
      for (const [k, raw] of Object.entries(b.fields)) {
        if (!FIELD_KEY_RE.test(k) || ['__proto__', 'constructor', 'prototype'].includes(k)) { errors[k] = 'invalid_key'; continue }
        const d = byKey.get(k)
        const v = normalizeFieldValue(d ? { type: d.type, options: Array.isArray(d.options) ? d.options : [] } : { type: 'text', options: [] }, raw)
        if (!v.ok) { errors[k] = v.error; continue }
        if (v.value === null) delete vars[k]
        else if (k in vars || Object.keys(vars).length < 100) vars[k] = v.value
        else errors[k] = 'too_many_fields'
      }
      if (Object.keys(errors).length) return res.status(400).json({ error: 'Invalid field values', code: 'invalid_fields', fields: errors })
      patch.variables = vars
    }
    if (Object.keys(patch).length) {
      const { error: uErr } = await db.from('contacts').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', contact.id).eq('user_id', ownerId)
      if (uErr) return crmDbError(res, uErr, 'v1 contact update')
    }
    if (b.lifecycle_stage && isLifecycleStage(b.lifecycle_stage)) await setLifecycle(db, ownerId, [contact.id], b.lifecycle_stage, ctx.actorId, 'api')
    if (b.source && isContactSource(b.source)) await recordContactSource(db, ownerId, [contact.id], b.source, b.source_detail || null)
    const { data: updated } = await db.from('contacts').select('*').eq('id', contact.id).eq('user_id', ownerId).maybeSingle()
    return res.status(200).json({ contact: publicContact(updated || contact) })
  } catch (e) {
    return crmDbError(res, e, 'v1 contact patch')
  }
}
