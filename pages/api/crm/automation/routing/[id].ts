import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAutomation, autoDbError, fieldErrors, check, qstr } from '@/lib/crm-automation/server'
import { BASIC_MATCH_TYPES, isUuid, sanitizeRoutingRule, type RoutingMatchType } from '@/lib/crm-automation/logic'
import { activePeople } from '@/lib/team-people'

// PATCH  /api/crm/automation/routing/:id
// DELETE /api/crm/automation/routing/:id
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PATCH' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const id = qstr(req.query.id)
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  const ctx = await requireAutomation(req, res, req.method === 'PATCH' ? { feature: ['allow_lead_assignment', 'allow_routing_rules'] } : {})
  if (!ctx) return
  const { db, ownerId, plan } = ctx
  try {
    const rule = check(await db.from('crm_routing_rules').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle())
    if (!rule) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    if (req.method === 'DELETE') {
      check(await db.from('crm_routing_rules').delete().eq('id', id).eq('user_id', ownerId))
      return res.status(200).json({ ok: true })
    }
    const body = (req.body || {}) as Record<string, unknown>
    const parsed = sanitizeRoutingRule({ ...body, ...(body.match_config !== undefined && body.match_type === undefined ? { match_type: rule.match_type } : {}) }, true)
    if (!parsed.ok) return fieldErrors(res, parsed.errors)
    const r = parsed.rule
    const type = (r.match_type || rule.match_type) as RoutingMatchType
    const prio = r.set_priority !== undefined ? r.set_priority : rule.set_priority
    if ((!BASIC_MATCH_TYPES.includes(type) || (prio && prio !== 'normal')) && !plan.allow_routing_rules) {
      return res.status(403).json({ error: 'Your plan does not include routing rules.', code: 'plan_feature', feature: 'allow_routing_rules', upgrade_required: true })
    }
    if (r.target_members) {
      const people = await activePeople(db, ownerId)
      r.target_members = r.target_members.filter(x => people.has(x))
      if (!r.target_members.length) return fieldErrors(res, [{ field: 'target_members', code: 'required' }])
    }
    const row = check(await db.from('crm_routing_rules').update({ ...r, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', ownerId).select('*').single())
    return res.status(200).json({ rule: row })
  } catch (e) {
    return autoDbError(res, e, 'routing rule')
  }
}
