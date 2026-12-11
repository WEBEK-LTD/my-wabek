import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAutomation, autoDbError, fieldErrors, check, accountPeople } from '@/lib/crm-automation/server'
import { effectiveStatus, isUuid, parseBusinessHours, shiftHours, withinHours, type PresenceRow, type ShiftRow } from '@/lib/crm-automation/logic'

// GET /api/crm/automation/shifts — every person: shift schedule, availability, on shift now, open load
// PUT /api/crm/automation/shifts { member_id, timezone, days, is_active } (plan: allow_shifts)
//     { member_id, clear: true } removes the schedule (the person counts as always on shift)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PUT') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireAutomation(req, res, req.method === 'PUT' ? { feature: 'allow_shifts' } : {})
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    const people = await accountPeople(db, ownerId)
    if (req.method === 'PUT') {
      const b = (req.body || {}) as Record<string, unknown>
      if (!isUuid(b.member_id) || !people.some(p => p.id === b.member_id)) return fieldErrors(res, [{ field: 'member_id', code: 'not_found' }])
      if (b.clear === true) {
        check(await db.from('crm_member_shifts').delete().eq('user_id', ownerId).eq('member_id', b.member_id))
      } else {
        const h = parseBusinessHours({ timezone: b.timezone, days: b.days })
        if (!h) return fieldErrors(res, [{ field: 'days', code: 'invalid' }])
        check(await db.from('crm_member_shifts').upsert({ user_id: ownerId, member_id: b.member_id, timezone: h.timezone, days: h.days, is_active: b.is_active !== false, updated_at: new Date().toISOString() }, { onConflict: 'user_id,member_id' }))
      }
    }
    const ids = people.map(p => p.id)
    const [shifts, presence, load] = await Promise.all([
      db.from('crm_member_shifts').select('member_id, timezone, days, is_active, updated_at').eq('user_id', ownerId),
      db.from('crm_member_presence').select('member_id, status, note, away_until, updated_at').eq('user_id', ownerId),
      ids.length ? db.rpc('crm_open_load', { p_owner: ownerId, p_members: ids }) : Promise.resolve({ data: [], error: null }),
    ])
    const sh = (check(shifts) || []) as (ShiftRow & { updated_at: string })[]
    const pr = (check(presence) || []) as (PresenceRow & { note: string | null; updated_at: string })[]
    const ld = new Map(((load.data || []) as { member_id: string; open_count: number }[]).map(r => [r.member_id, Number(r.open_count) || 0]))
    const now = new Date()
    return res.status(200).json({
      members: people.map(p => {
        const s = sh.find(x => x.member_id === p.id) || null
        const pres = pr.find(x => x.member_id === p.id)
        const h = shiftHours(s || undefined)
        return {
          id: p.id, name: p.name, email: p.email, avatar_url: p.avatar_url, role: p.role,
          shift: s ? { timezone: s.timezone, days: s.days, is_active: s.is_active } : null,
          on_shift: h ? withinHours(h, now) : null,
          status: effectiveStatus(pres, now), note: pres?.note || null, away_until: pres?.away_until || null,
          open_load: ld.get(p.id) || 0,
        }
      }),
    })
  } catch (e) {
    return autoDbError(res, e, 'shifts')
  }
}
