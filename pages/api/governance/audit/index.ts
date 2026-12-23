import type { NextApiRequest, NextApiResponse } from 'next'
import { accountActors, govFail, requireGov } from '@/lib/governance/server'
import { auditFilter, auditQuery } from '@/lib/governance/audit-query'

/**
 * GET /api/governance/audit?entity_type&action&actor_id&entity_id&q&from&to&page&limit(≤100)
 *   → { events, total, page, limit, people, can_export }
 * Team permission "governance" (view); plan allow_audit_log (Starter).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_audit_log', methods: ['GET'] })
  if (!c) return
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1)
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || '50'), 10) || 50, 1), 100)
  try {
    const { data, error, count } = await auditQuery(c.ownerId, await auditFilter(c.ownerId, req.query as Record<string, unknown>), '*', true)
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .range((page - 1) * limit, page * limit - 1)
    if (error) return govFail(res, 'audit.list', error)
    const people = await accountActors(c.ownerId)
    return res.status(200).json({ events: data || [], total: count || 0, page, limit, people, can_export: c.plan.allow_audit_export })
  } catch (e) {
    return govFail(res, 'audit.list', e)
  }
}
