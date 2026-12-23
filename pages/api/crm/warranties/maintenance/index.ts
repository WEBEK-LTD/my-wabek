// Maintenance plans (#80).
//   GET  /api/crm/warranties/maintenance?contact_id= → { plans, today }  (due soonest first)
//   POST /api/crm/warranties/maintenance { contact_id, title, interval_months, next_due_on, ends_on?, remind_days_before?, warranty_id?, instance_id?, notes? }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCrm, dbFail, isUuid } from '@/lib/crm-support/server'
import { MAINTENANCE_COLUMNS, accountToday, pageOf, parseMaintenanceInput, recordSearch } from '@/lib/crm-support/warranties'
import { totalPastEnd } from '@/lib/contacts-query'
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
    const list = (select: string, head = false) => db.from('maintenance_plans').select(select, { count: 'exact', head }).eq('user_id', caller.ownerId)
    const out = (rows: unknown) => ((rows || []) as Record<string, unknown>[]).map(withState)
    const contactId = req.query.contact_id
    if (contactId !== undefined) {
      if (!isUuid(contactId)) return res.status(400).json({ error: 'Invalid contact_id' })
      if (!(await recordVisible(access, 'contact', contactId))) return res.status(404).json({ error: 'Contact not found', field: 'contact_id' })
      const { data, error, count } = await list(MAINTENANCE_COLUMNS).eq('contact_id', contactId)
        .order('is_active', { ascending: false }).order('next_due_on').order('id').limit(1000)
      if (error) return dbFail(res, 'maintenance.list', error)
      return res.status(200).json({ plans: out(data), total: count || 0, today })
    }
    const { page, limit, from, to } = pageOf(req)
    const open = (select: string, head = false) => applyContactAccess(list(innerContact(select, access), head), access)
    let q = open(MAINTENANCE_COLUMNS)
    if (req.query.filter === 'due') q = q.lte('attention_on', today)
    const match = recordSearch(req.query.q)
    if (match) q = q.or(match)
    const [{ data, error, count }, all, due] = await Promise.all([
      q.order('is_active', { ascending: false }).order('next_due_on').order('id').range(from, to),
      page > 1 ? null : open('id', true),
      // due soon or overdue
      page > 1 ? null : open('id', true).lte('attention_on', today),
    ])
    const past = totalPastEnd(error)
    if (error && past === null) return dbFail(res, 'maintenance.list', error)
    return res.status(200).json({
      plans: out(data), total: past ?? (count || 0), page, limit, today,
      ...(all && due && !all.error && !due.error ? { counts: { all: all.count || 0, due: due.count || 0 } } : {}),
    })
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
