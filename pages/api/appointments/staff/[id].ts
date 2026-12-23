import type { NextApiRequest, NextApiResponse } from 'next'
import { parseStaff } from '@/lib/appointments/validate'
import { revokeGoogle } from '@/lib/appointments/google'
import { check, isUuid, loadServices, loadStaff, requireScheduling, sendError, staffPublic, underLimit } from '@/lib/appointments/server'
import { people } from '@/lib/reports/server'

// PUT /api/appointments/staff/:id · DELETE (archives when it has appointments)
// DELETE answers 409 only_staff { services } when services would be left with
// nobody; again with ?replace_by=<staff id> (that person takes them over) or
// ?switch_off=1 (they are switched off). They never open to the whole team.
// POST { action: 'google_disconnect' }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'appointments')
  if (!ctx) return
  const { db, userId, access } = ctx
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const { data: existing } = await db.from('appointment_staff').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
    if (!existing) return res.status(404).json({ error: 'Not found' })
    if (req.method === 'PUT') {
      const p = parseStaff(req.body || {}, false)
      if (!p.ok) return res.status(400).json({ error: `Invalid value: ${p.fields.join(', ')}`, code: 'invalid_fields', fields: p.fields })
      const member = p.value.member_user_id
      if (member && member !== existing.member_user_id && !(await people(db, userId)).some(m => m.active && m.id === member)) {
        return res.status(400).json({ error: 'Invalid value: member_user_id', code: 'invalid_fields', fields: ['member_user_id'] })
      }
      if (p.value.is_active === true && !(existing as { is_active: boolean }).is_active) {
        const { count } = await db.from('appointment_staff').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('is_active', true)
        if (!underLimit(access.maxStaff, count || 0)) return res.status(403).json({ error: `Your plan allows ${access.maxStaff} staff members`, code: 'plan_limit', limit: access.maxStaff, upgrade_required: true })
      }
      const row = check(await db.from('appointment_staff').update({ ...p.value, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', userId).select('*').single())
      return res.status(200).json({ staff: staffPublic(row as never) })
    }
    if (req.method === 'POST' && (req.body || {}).action === 'google_disconnect') {
      await revokeGoogle(existing as never)
      await db.from('appointment_time_off').delete().eq('staff_id', id).eq('source', 'google')
      const row = check(await db.from('appointment_staff').update({ google_refresh_token: null, google_email: null, google_synced_at: null, google_sync_error: null, google_pending_deletes: [] }).eq('id', id).eq('user_id', userId).select('*').single())
      return res.status(200).json({ staff: staffPublic(row as never) })
    }
    if (req.method === 'DELETE') {
      const [services, everybody] = await Promise.all([loadServices(db, userId), loadStaff(db, userId, { activeOnly: true })])
      const others = new Set(everybody.filter(s => s.id !== id).map(s => s.id))
      const alone = services.filter(s => s.staff_ids.includes(id) && !s.staff_ids.some(x => others.has(x)))
      const open = alone.filter(s => s.is_active)
      const replace = isUuid(req.query.replace_by) ? req.query.replace_by : null
      if (replace && !others.has(replace)) return res.status(400).json({ error: 'Invalid staff', code: 'invalid_fields', fields: ['replace_by'] })
      if (open.length && !replace && !req.query.switch_off) {
        return res.status(409).json({ error: 'Nobody else offers these services', code: 'only_staff', services: open.map(s => ({ id: s.id, name: s.name })) })
      }
      const ids = alone.map(s => s.id)
      if (ids.length && replace) check(await db.from('appointment_service_staff').upsert(ids.map(service_id => ({ service_id, staff_id: replace, user_id: userId })), { onConflict: 'service_id,staff_id', ignoreDuplicates: true }).select('service_id'))
      else if (ids.length) check(await db.from('appointment_services').update({ is_active: false, updated_at: new Date().toISOString() }).in('id', ids).eq('user_id', userId).select('id'))
      const { count } = await db.from('appointments').select('id', { count: 'exact', head: true }).eq('staff_id', id)
      if ((existing as { google_refresh_token?: string }).google_refresh_token) await revokeGoogle(existing as never)
      if (count) {
        // What Google said about their day no longer reaches us, so it must not block anything.
        await db.from('appointment_time_off').delete().eq('staff_id', id).eq('source', 'google')
        check(await db.from('appointment_staff').update({ is_active: false, google_refresh_token: null, google_email: null, google_synced_at: null, google_sync_error: null, google_pending_deletes: [] }).eq('id', id).eq('user_id', userId).select('id'))
        return res.status(200).json({ archived: true })
      }
      check(await db.from('appointment_staff').delete().eq('id', id).eq('user_id', userId).select('id'))
      return res.status(200).json({ deleted: true })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
