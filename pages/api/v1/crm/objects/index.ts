import { withIbApi } from '@/lib/insights/v1'
import { listTypes, objectErrorStatus } from '@/lib/crm-objects/server'
import { defineObjectType } from '@/lib/crm-objects'
import { apiRecordAccess } from '@/lib/governance/scope'

// GET  /api/v1/crm/objects (crm:read) → { objects: [{ key, label, label_plural, icon, fields, primary_field, relations, records_count }] }
// POST /api/v1/crm/objects (crm:write) { key*, label*, label_plural?, icon?, description?, fields*, primary_field?, relations? }
//      Idempotent by key: an existing object gets the missing fields added. → { object, created }
export default withIbApi('b2b', 'allow_custom_objects', ['GET', 'POST'], async (req, res, ctx) => {
  const out = (t: Record<string, unknown>) => ({ key: t.key, label: t.label, label_plural: t.label_plural, icon: t.icon, description: t.description ?? null, fields: t.fields, primary_field: t.primary_field, relations: t.relations, records_count: t.records_count, created_at: t.created_at, updated_at: t.updated_at })
  if (req.method === 'GET') return res.status(200).json({ objects: (await listTypes(ctx.db, ctx.ownerId, await apiRecordAccess(ctx.auth))).map(t => out(t as unknown as Record<string, unknown>)) })
  try {
    const r = await defineObjectType(ctx.ownerId, ctx.body as never, { source: 'api' })
    return res.status(r.created ? 201 : 200).json({ object: out(r.type as unknown as Record<string, unknown>), created: r.created })
  } catch (e) {
    const m = objectErrorStatus(e); if (m) return res.status(m.status).json(m.body); throw e
  }
})
