// Maintenance plans (#80).
//   GET  /api/crm/warranties/maintenance?contact_id= → { plans, today }  (due soonest first)
//   POST /api/crm/warranties/maintenance { contact_id, title, interval_months, next_due_on, ends_on?, remind_days_before?, warranty_id?, instance_id?, notes? }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCrm, dbFail, isUuid } from '@/lib/crm-support/server'
import { MAINTENANCE_COLUMNS, accountToday, parseMaintenanceInput } from '@/lib/crm-support/warranties'
import { maintenanceState } from '@/lib/crm-support/warranty-dates'
import { applyContactAccess, innerContact, recordAccess, recordVisible } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const caller = await requireCrm(req, res, 'allow_warranties')
  if (!caller) return
  const db = supabaseAdmin()
  const [today, access] = await Promise.all([accountToday(caller.ownerId), recordAccess(caller.user)])
  const withState = (r: Record<string, unknown>) => ({ ...r, state: maintenanceState(r as never, today) })

  if (req.method === 'GET') {
    const list = (select: string) => db.from('maintenance_plans').select(select).eq('user_id', caller.ownerId)
      .order('is_active', { ascending: false }).order('next_due_on', { ascending: true }).limit(1000)
    const contactId = req.query.contact_id
    let q
    if (contactId !== undefined) {
      if (!isUuid(contactId)) return res.status(400).json({ error: 'Invalid contact_id' })
      if (!(await recordVisible(access, 'contact', contactId))) return res.status(404).json({ error: 'Contact not found', field: 'contact_id' })
      q = list(MAINTENANCE_COLUMNS).eq('contact_id', contactId)
    } else q = applyContactAccess(list(innerContact(MAINTENANCE_COLUMNS, access)), access)
    const { data, error } = await q
    if (error) return dbFail(res, 'maintenance.list', error)
    return res.status(200).json({ plans: (data || []).map(r => withState(r as unknown as Record<string, unknown>)), today })
  }

  const parsed = parseMaintenanceInput((req.body || {}) as Record<string, unknown>, { partial: false })
  if (!parsed.ok) return res.status(400).json({ error: parsed.error, field: parsed.field })
  const { data: c, error: cErr } = await db.from('contacts').select('id').eq('id', parsed.value.contact_id as string).eq('user_id', caller.ownerId).maybeSingle()
  if (cErr) return dbFail(res, 'maintenance.contact', cErr)
  if (!c || !(await recordVisible(access, 'contact', c.id))) return res.status(404).json({ error: 'Contact not found', field: 'contact_id' })
  if (parsed.value.warranty_id) {
    const { data: w } = await db.from('warranties').select('id').eq('id', parsed.value.warranty_id as string).eq('user_id', caller.ownerId).maybeSingle()
    if (!w) parsed.value.warranty_id = null
  }
  const { data, error } = await db.from('maintenance_plans').insert({ ...parsed.value, user_id: caller.ownerId }).select(MAINTENANCE_COLUMNS).single()
  if (error) return dbFail(res, 'maintenance.create', error)
  return res.status(201).json({ plan: withState(data as Record<string, unknown>) })
}
