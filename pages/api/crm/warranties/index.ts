// Warranties (#80).
//   GET  /api/crm/warranties?contact_id=&filter=all|active|expiring|expired|void&q=
//        → { warranties, counts, today }
//   POST /api/crm/warranties { contact_id, product_name, serial_number?, purchase_date?, starts_on?, expires_on? | months, remind_days_before?, notes?, instance_id? }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCrm, dbFail, isUuid } from '@/lib/crm-support/server'
import { WARRANTY_COLUMNS, accountToday, parseWarrantyInput } from '@/lib/crm-support/warranties'
import { addDays, warrantyState } from '@/lib/crm-support/warranty-dates'
import { applyContactAccess, innerContact, recordAccess, recordVisible } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const caller = await requireCrm(req, res, 'allow_warranties')
  if (!caller) return
  const db = supabaseAdmin()
  const [today, access] = await Promise.all([accountToday(caller.ownerId), recordAccess(caller.user)])

  if (req.method === 'GET') {
    const contactId = req.query.contact_id
    const list = (select: string) => db.from('warranties').select(select).eq('user_id', caller.ownerId).order('expires_on', { ascending: true }).limit(1000)
    let q
    if (contactId !== undefined) {
      if (!isUuid(contactId)) return res.status(400).json({ error: 'Invalid contact_id' })
      if (!(await recordVisible(access, 'contact', contactId))) return res.status(404).json({ error: 'Contact not found', field: 'contact_id' })
      q = list(WARRANTY_COLUMNS).eq('contact_id', contactId)
    } else q = applyContactAccess(list(innerContact(WARRANTY_COLUMNS, access)), access)
    const { data, error } = await q
    if (error) return dbFail(res, 'warranties.list', error)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows = ((data || []) as any[]).map(r => ({ ...r, state: warrantyState(r as { status: string; expires_on: string }, today) }))
    const counts = { all: rows.length, active: 0, expiring: 0, expired: 0, void: 0 }
    for (const r of rows) {
      if (r.state === 'active' || r.state === 'expiring') counts.active++
      if (r.state === 'expiring') counts.expiring++
      if (r.state === 'expired') counts.expired++
      if (r.state === 'void') counts.void++
    }
    const filter = String(req.query.filter || 'all')
    const needle = String(req.query.q || '').trim().toLowerCase().slice(0, 100)
    const shown = rows.filter(r => {
      if (filter === 'active' && r.state !== 'active' && r.state !== 'expiring') return false
      if ((filter === 'expiring' || filter === 'expired' || filter === 'void') && r.state !== filter) return false
      if (!needle) return true
      const c = (Array.isArray(r.contacts) ? r.contacts[0] : r.contacts) as { name?: string; phone?: string } | null
      return [r.product_name, r.serial_number, c?.name, c?.phone].some(v => String(v || '').toLowerCase().includes(needle))
    })
    return res.status(200).json({ warranties: shown, counts, today, soon_until: addDays(today, 30) })
  }

  const parsed = parseWarrantyInput((req.body || {}) as Record<string, unknown>, { partial: false, today })
  if (!parsed.ok) return res.status(400).json({ error: parsed.error, field: parsed.field })
  const { data: contact, error: cErr } = await db.from('contacts').select('id').eq('id', parsed.value.contact_id as string).eq('user_id', caller.ownerId).maybeSingle()
  if (cErr) return dbFail(res, 'warranties.contact', cErr)
  if (!contact || !(await recordVisible(access, 'contact', contact.id))) return res.status(404).json({ error: 'Contact not found', field: 'contact_id' })
  const { data, error } = await db.from('warranties').insert({ ...parsed.value, user_id: caller.ownerId, source: 'dashboard' }).select(WARRANTY_COLUMNS).single()
  if (error) return dbFail(res, 'warranties.create', error)
  return res.status(201).json({ warranty: { ...data, state: warrantyState(data as { status: string; expires_on: string }, today) } })
}
