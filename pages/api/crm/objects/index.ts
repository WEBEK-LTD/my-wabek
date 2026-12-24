import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf } from '@/lib/insights/server'
import { createType, listTypes, objectErrorStatus } from '@/lib/crm-objects/server'
import { recordAccess } from '@/lib/governance/scope'

/**
 * GET  /api/crm/objects → { types: [{ ...type, records_count }], max }
 * POST /api/crm/objects { key?, label*, label_plural?, icon?, description?, fields*: [{ key?, label, type, options?, currency?, required?, primary? }], primary_field?, relations? }
 *      → 201 { type } | 409 duplicate_key | 403 plan_limit
 *      Keys that are left out are chosen here. The title field is named in primary_field, or marked with primary: true when it has no key yet.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_custom_objects', methods: ['GET', 'POST'] })
  if (!ctx) return
  try {
    if (req.method === 'GET') return res.status(200).json({ types: await listTypes(ctx.db, ctx.ownerId, await recordAccess(ctx.user)), max: ctx.plan.limits.max_custom_objects })
    return res.status(201).json({ type: await createType(ctx.db, ctx.ownerId, ctx.actorId, ctx.plan, bodyOf(req)) })
  } catch (e) {
    const m = objectErrorStatus(e)
    if (m) return res.status(m.status).json(m.body)
    return ibDbError(res, e, 'objects')
  }
}
