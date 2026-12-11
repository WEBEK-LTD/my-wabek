import type { NextApiRequest, NextApiResponse } from 'next'
import { requireGovApi } from '@/lib/governance/v1'
import { auditQuery, parseAuditFilter } from '@/lib/governance/audit-query'

// GET /api/v1/governance/audit?entity_type&action&actor_id&entity_id&from&to&limit(≤200)&offset   (crm:read, owner keys)
//     → { events: [{ id, created_at, actor_id, actor_label, via, action, entity_type, entity_id, summary, before, after }], total }
const COLS = 'id, created_at, actor_id, actor_label, via, action, entity_type, entity_id, summary, before, after'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGovApi(req, res, { feature: 'allow_audit_log', read: 'crm:read', ownerKeysOnly: true, methods: ['GET'] })
  if (!c) return
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || '50'), 10) || 50, 1), 200)
  const offset = Math.max(parseInt(String(req.query.offset || '0'), 10) || 0, 0)
  const f = parseAuditFilter(req.query as Record<string, unknown>)
  delete f.q
  const { data, error, count } = await auditQuery(c.ownerId, f, COLS, true).range(offset, offset + limit - 1)
  if (error) return res.status(500).json({ error: 'Something went wrong. Try again.' })
  return res.status(200).json({ events: data || [], total: count || 0, limit, offset })
}
