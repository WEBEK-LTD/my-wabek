// One maintenance plan.
//   PATCH  partial update ({ done: true, done_on? } records a visit: last_done_on, next due += interval)
//   DELETE
//   POST   send its reminder now → { ok, error }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCrm, dbFail, isUuid } from '@/lib/crm-support/server'
import { MAINTENANCE_COLUMNS, accountToday, parseMaintenanceInput, remindNow } from '@/lib/crm-support/warranties'
import { NO_FAILURE, isIsoDate, maintenanceState, nextDueAfterDone } from '@/lib/crm-support/warranty-dates'
import { recordAccess, recordVisible } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['PATCH', 'DELETE', 'POST'].includes(req.method || '')) return res.status(405).json({ error: 'Method not allowed' })
  const caller = await requireCrm(req, res, 'allow_warranties')
  if (!caller) return
  const { id } = req.query
  if (!isUuid(id)) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()
  const { data: row, error } = await db.from('maintenance_plans').select('id, contact_id, interval_months, next_due_on').eq('id', id).eq('user_id', caller.ownerId).maybeSingle()
  if (error) return dbFail(res, 'maintenance.get', error)
  const access = await recordAccess(caller.user)
  if (!row || !(await recordVisible(access, 'contact', row.contact_id))) return res.status(404).json({ error: 'Maintenance plan not found' })

  if (req.method === 'DELETE') {
    const { error: dErr } = await db.from('maintenance_plans').delete().eq('id', id).eq('user_id', caller.ownerId)
    if (dErr) return dbFail(res, 'maintenance.delete', dErr)
    return res.status(200).json({ ok: true })
  }

  if (req.method === 'POST') {
    try {
      return res.status(200).json(await remindNow('maintenance', caller.ownerId, id, caller.actorId))
    } catch (e) { return dbFail(res, 'maintenance.remind', e as { message?: string }) }
  }

  const today = await accountToday(caller.ownerId)
  const body = (req.body || {}) as Record<string, unknown>
  let patch: Record<string, unknown>
  if (body.done === true) {
    const doneOn = isIsoDate(body.done_on) ? body.done_on : today
    patch = { last_done_on: doneOn, next_due_on: nextDueAfterDone(doneOn, row.interval_months) }
  } else {
    const parsed = parseMaintenanceInput(body, { partial: true })
    if (!parsed.ok) return res.status(400).json({ error: parsed.error, field: parsed.field })
    if (parsed.value.contact_id) {
      const { data: c } = await db.from('contacts').select('id').eq('id', parsed.value.contact_id as string).eq('user_id', caller.ownerId).maybeSingle()
      if (!c || !(await recordVisible(access, 'contact', c.id))) return res.status(404).json({ error: 'Contact not found', field: 'contact_id' })
    }
    patch = parsed.value
  }
  if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to update' })
  // A new date has its own reminder; for another customer a failed one is tried again.
  if (patch.next_due_on && patch.next_due_on !== row.next_due_on) Object.assign(patch, NO_FAILURE, { reminder_sent_for: null })
  else if (patch.contact_id && patch.contact_id !== row.contact_id) Object.assign(patch, NO_FAILURE)
  const { data, error: uErr } = await db.from('maintenance_plans').update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id).eq('user_id', caller.ownerId).select(MAINTENANCE_COLUMNS).single()
  if (uErr) return dbFail(res, 'maintenance.update', uErr)
  return res.status(200).json({ plan: { ...data, state: maintenanceState(data as never, today) } })
}
