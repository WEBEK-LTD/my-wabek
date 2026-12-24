// One warranty: PATCH (any field of POST, partial) · DELETE · POST = send its reminder now → { ok, error }.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCrm, dbFail, isUuid } from '@/lib/crm-support/server'
import { WARRANTY_COLUMNS, accountToday, parseWarrantyInput, remindNow } from '@/lib/crm-support/warranties'
import { NO_FAILURE, warrantyState } from '@/lib/crm-support/warranty-dates'
import { recordAccess, recordVisible } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['PATCH', 'DELETE', 'POST'].includes(req.method || '')) return res.status(405).json({ error: 'Method not allowed' })
  const caller = await requireCrm(req, res, 'allow_warranties')
  if (!caller) return
  const { id } = req.query
  if (!isUuid(id)) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()
  const { data: row, error } = await db.from('warranties').select('id, contact_id, starts_on, expires_on, reminder_sent_at').eq('id', id).eq('user_id', caller.ownerId).maybeSingle()
  if (error) return dbFail(res, 'warranties.get', error)
  const access = await recordAccess(caller.user)
  if (!row || !(await recordVisible(access, 'contact', row.contact_id))) return res.status(404).json({ error: 'Warranty not found' })

  if (req.method === 'DELETE') {
    const { error: dErr } = await db.from('warranties').delete().eq('id', id).eq('user_id', caller.ownerId)
    if (dErr) return dbFail(res, 'warranties.delete', dErr)
    return res.status(200).json({ ok: true })
  }

  if (req.method === 'POST') {
    try {
      return res.status(200).json(await remindNow('warranty', caller.ownerId, id, caller.actorId))
    } catch (e) { return dbFail(res, 'warranties.remind', e as { message?: string }) }
  }

  const today = await accountToday(caller.ownerId)
  const body = { ...(req.body || {}) } as Record<string, unknown>
  // "months" on an update counts from the (new or stored) start date.
  if (body.months !== undefined && body.starts_on === undefined) body.starts_on = row.starts_on
  const parsed = parseWarrantyInput(body, { partial: true, today })
  if (!parsed.ok) return res.status(400).json({ error: parsed.error, field: parsed.field })
  if (parsed.value.contact_id) {
    const { data: c } = await db.from('contacts').select('id').eq('id', parsed.value.contact_id as string).eq('user_id', caller.ownerId).maybeSingle()
    if (!c || !(await recordVisible(access, 'contact', c.id))) return res.status(404).json({ error: 'Contact not found', field: 'contact_id' })
  }
  if (!Object.keys(parsed.value).length) return res.status(400).json({ error: 'Nothing to update' })
  // A new end date has its own reminder; for another customer a failed one is tried again.
  const v = parsed.value
  if (v.expires_on && v.expires_on !== row.expires_on) Object.assign(v, NO_FAILURE, { reminder_sent_at: null })
  else if (v.contact_id && v.contact_id !== row.contact_id) Object.assign(v, NO_FAILURE)
  const { data, error: uErr } = await db.from('warranties').update({ ...parsed.value, updated_at: new Date().toISOString() })
    .eq('id', id).eq('user_id', caller.ownerId).select(WARRANTY_COLUMNS).single()
  if (uErr) {
    if (uErr.code === '23514') return res.status(400).json({ error: 'The expiry date is before the start date', field: 'expires_on' })
    return dbFail(res, 'warranties.update', uErr)
  }
  return res.status(200).json({ warranty: { ...data, state: warrantyState(data as { status: string; expires_on: string }, today) } })
}
