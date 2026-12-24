import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAutomation, autoDbError, fieldErrors, check, loadSettings, type DB } from '@/lib/crm-automation/server'
import { isUuid, parseBusinessHours, type FieldError } from '@/lib/crm-automation/logic'
import { activePeople } from '@/lib/team-people'

// GET /api/crm/automation/settings — lead assignment + no-reply alert settings
// PUT /api/crm/automation/settings — partial update
//   assignment fields need allow_lead_assignment; no-reply fields allow_noreply_alerts.
//   People who left or are suspended are not shown, and dropped when posted.
const ASSIGN_KEYS = ['assign_enabled', 'assign_strategy', 'assign_pool', 'assign_conversations', 'assign_deals', 'respect_availability', 'respect_shifts', 'reassign_on_leave'] as const
const NOREPLY_KEYS = ['noreply_enabled', 'noreply_minutes', 'escalate_enabled', 'escalate_minutes', 'escalate_to', 'noreply_business_hours', 'business_hours'] as const

async function view(db: DB, ownerId: string) {
  const [settings, people] = await Promise.all([loadSettings(db, ownerId), activePeople(db, ownerId)])
  const { rr_cursor: _c, ...rest } = settings // eslint-disable-line @typescript-eslint/no-unused-vars
  return { ...rest, assign_pool: rest.assign_pool.filter(id => people.has(id)), escalate_to: rest.escalate_to && people.has(rest.escalate_to) ? rest.escalate_to : null }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PUT') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireAutomation(req, res)
  if (!ctx) return
  const { db, ownerId, plan } = ctx
  try {
    if (req.method === 'GET') return res.status(200).json({ settings: await view(db, ownerId) })
    const b = (req.body || {}) as Record<string, unknown>
    const touchesAssign = ASSIGN_KEYS.some(k => b[k] !== undefined)
    const touchesNoReply = NOREPLY_KEYS.some(k => b[k] !== undefined)
    if (touchesAssign && !plan.allow_lead_assignment) return res.status(403).json({ error: 'Your plan does not include lead assignment.', code: 'plan_feature', feature: 'allow_lead_assignment', upgrade_required: true })
    if (touchesNoReply && !plan.allow_noreply_alerts) return res.status(403).json({ error: 'Your plan does not include no-reply alerts.', code: 'plan_feature', feature: 'allow_noreply_alerts', upgrade_required: true })

    const errors: FieldError[] = []
    const patch: Record<string, unknown> = {}
    const bool = (k: string) => { if (b[k] !== undefined) patch[k] = b[k] === true }
    for (const k of ['assign_enabled', 'assign_conversations', 'assign_deals', 'respect_availability', 'respect_shifts', 'reassign_on_leave', 'noreply_enabled', 'escalate_enabled', 'noreply_business_hours']) bool(k)
    if (b.assign_strategy !== undefined) patch.assign_strategy = b.assign_strategy === 'load' ? 'load' : 'round_robin'
    const people = await activePeople(db, ownerId)
    const isPerson = (id: unknown): id is string => isUuid(id) && people.has(id)
    if (b.assign_pool !== undefined) patch.assign_pool = Array.from(new Set((Array.isArray(b.assign_pool) ? b.assign_pool : []).filter(isPerson)))
    for (const k of ['noreply_minutes', 'escalate_minutes']) {
      if (b[k] === undefined) continue
      const n = Math.round(Number(b[k]))
      if (!Number.isFinite(n) || n < 1 || n > 10080) errors.push({ field: k, code: 'range' })
      else patch[k] = n
    }
    if (b.escalate_to !== undefined) patch.escalate_to = isPerson(b.escalate_to) ? b.escalate_to : null
    if (b.business_hours !== undefined) {
      if (b.business_hours === null) patch.business_hours = null
      else {
        const h = parseBusinessHours(b.business_hours)
        if (!h) errors.push({ field: 'business_hours', code: 'invalid' }); else patch.business_hours = h
      }
    }
    if (errors.length) return fieldErrors(res, errors)
    check(await db.from('crm_automation_settings').upsert({ user_id: ownerId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }))
    return res.status(200).json({ settings: await view(db, ownerId) })
  } catch (e) {
    return autoDbError(res, e, 'settings')
  }
}
