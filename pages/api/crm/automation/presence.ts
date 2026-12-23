import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAccountPerson, autoDbError, check, accountPeople } from '@/lib/crm-automation/server'
import { memberCan } from '@/lib/auth'
import { effectiveStatus, isUuid } from '@/lib/crm-automation/logic'

// GET /api/crm/automation/presence — my availability
// PUT /api/crm/automation/presence { status: 'available'|'away', note?, away_until?, member_id? }
//     A note or return time that is not sent stays as it is.
//     member_id (someone else) needs edit rights on CRM automation.
// Any person of the account; used by lead assignment, routing and team chat.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PUT') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireAccountPerson(req, res)
  if (!ctx) return
  const { db, ownerId, actorId } = ctx
  if (!ctx.plan.allow_lead_assignment && !ctx.plan.allow_routing_rules && !ctx.plan.allow_team_chat && !ctx.plan.allow_shifts) {
    return res.status(403).json({ error: 'Your plan does not include availability.', code: 'plan_feature', feature: 'allow_lead_assignment', upgrade_required: true })
  }
  try {
    if (req.method === 'PUT') {
      const b = (req.body || {}) as Record<string, unknown>
      let member = actorId
      if (b.member_id !== undefined && b.member_id !== actorId) {
        if (!isUuid(b.member_id) || !memberCan(ctx.user, 'crm_automation', 'PUT')) return res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden' })
        if (!(await accountPeople(db, ownerId)).some(p => p.id === b.member_id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
        member = b.member_id
      }
      const now = check(await db.from('crm_member_presence').select('member_id, status, note, away_until').eq('user_id', ownerId).eq('member_id', member).maybeSingle())
      const status = b.status === 'away' || b.status === 'available' ? b.status : effectiveStatus(now || undefined)
      // Note and return time stay unless they are sent; both end when the person is back.
      const kept = status === 'away' && effectiveStatus(now || undefined) === 'away' ? now : null
      const until = typeof b.away_until === 'string' && !Number.isNaN(Date.parse(b.away_until)) && Date.parse(b.away_until) > Date.now() ? new Date(b.away_until).toISOString() : null
      check(await db.from('crm_member_presence').upsert({
        user_id: ownerId, member_id: member, status,
        note: status !== 'away' ? null : b.note === undefined ? kept?.note || null : typeof b.note === 'string' ? b.note.trim().slice(0, 120) || null : null,
        away_until: status !== 'away' ? null : b.away_until === undefined ? kept?.away_until || null : until,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,member_id' }))
    }
    const row = check(await db.from('crm_member_presence').select('member_id, status, note, away_until').eq('user_id', ownerId).eq('member_id', actorId).maybeSingle())
    return res.status(200).json({ status: effectiveStatus(row || undefined), note: row?.note || null, away_until: row?.away_until || null })
  } catch (e) {
    return autoDbError(res, e, 'presence')
  }
}
