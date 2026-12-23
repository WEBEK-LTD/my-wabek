import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAutomation, autoDbError, fieldErrors, check } from '@/lib/crm-automation/server'
import { BASIC_MATCH_TYPES, isUuid, sanitizeRoutingRule } from '@/lib/crm-automation/logic'
import { activePeople } from '@/lib/team-people'

// GET  /api/crm/automation/routing — routing rules, in order (target_members: people still in the team)
// POST /api/crm/automation/routing — create (country / language / source: lead
//      assignment plan; VIP / high value / keyword / ad / tag + priority: routing rules plan)
// PUT  /api/crm/automation/routing { order: [ids] } — reorder
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'POST', 'PUT'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireAutomation(req, res, req.method === 'GET' ? {} : { feature: ['allow_lead_assignment', 'allow_routing_rules'] })
  if (!ctx) return
  const { db, ownerId, plan } = ctx
  try {
    if (req.method === 'GET') {
      const people = await activePeople(db, ownerId)
      const rules = check(await db.from('crm_routing_rules').select('*').eq('user_id', ownerId).order('position').order('created_at')) || []
      return res.status(200).json({ rules: rules.map(r => ({ ...r, target_members: ((r.target_members || []) as string[]).filter(id => people.has(id)) })) })
    }
    if (req.method === 'PUT') {
      const order = (Array.isArray(req.body?.order) ? req.body.order : []).filter(isUuid) as string[]
      for (let i = 0; i < order.length && i < 100; i++) {
        check(await db.from('crm_routing_rules').update({ position: (i + 1) * 10, updated_at: new Date().toISOString() }).eq('id', order[i]).eq('user_id', ownerId))
      }
      return res.status(200).json({ ok: true })
    }
    const parsed = sanitizeRoutingRule(req.body)
    if (!parsed.ok) return fieldErrors(res, parsed.errors)
    const r = parsed.rule
    const advanced = !BASIC_MATCH_TYPES.includes(r.match_type!) || !!(r.set_priority && r.set_priority !== 'normal')
    if (advanced && !plan.allow_routing_rules) return res.status(403).json({ error: 'Your plan does not include routing rules.', code: 'plan_feature', feature: 'allow_routing_rules', upgrade_required: true })
    const people = await activePeople(db, ownerId)
    r.target_members = (r.target_members || []).filter(id => people.has(id))
    if (!r.target_members.length) return fieldErrors(res, [{ field: 'target_members', code: 'required' }])
    const { data: last } = await db.from('crm_routing_rules').select('position').eq('user_id', ownerId).order('position', { ascending: false }).limit(1)
    const row = check(await db.from('crm_routing_rules').insert({ ...r, is_active: r.is_active ?? true, user_id: ownerId, position: ((last?.[0]?.position as number) || 0) + 10 }).select('*').single())
    return res.status(201).json({ rule: row })
  } catch (e) {
    return autoDbError(res, e, 'routing')
  }
}
