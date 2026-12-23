// Warranties (#80).
//   GET  /api/crm/warranties?filter=all|active|expiring|expired|void&q=&page=&limit=
//        → { warranties, total, counts (page 1), today, soon_until }
//        ?contact_id= → all warranties of one customer
//   POST /api/crm/warranties { contact_id, product_name, serial_number?, purchase_date?, starts_on?, expires_on? | months, remind_days_before?, notes?, instance_id? }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCrm, dbFail, isUuid } from '@/lib/crm-support/server'
import { WARRANTY_COLUMNS, accountToday, pageOf, parseWarrantyInput, recordSearch } from '@/lib/crm-support/warranties'
import { totalPastEnd } from '@/lib/contacts-query'
import { addDays, warrantyState } from '@/lib/crm-support/warranty-dates'
import { applyContactAccess, innerContact, recordAccess, recordVisible } from '@/lib/governance/scope'

/** Rows of one filter, by the rules of warrantyState(): "active" includes the ones that expire soon. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function inState<Q extends { eq: any; neq: any; gte: any; lte: any; lt: any }>(q: Q, state: string, today: string): Q {
  if (state === 'void') return q.eq('status', 'void')
  if (state === 'expired') return q.neq('status', 'void').lt('expires_on', today)
  if (state === 'active' || state === 'expiring') {
    const live = q.neq('status', 'void').gte('expires_on', today)
    return state === 'active' ? live : live.lte('expires_on', addDays(today, 30))
  }
  return q
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const caller = await requireCrm(req, res, 'allow_warranties')
  if (!caller) return
  const db = supabaseAdmin()
  const [today, access] = await Promise.all([accountToday(caller.ownerId), recordAccess(caller.user)])

  if (req.method === 'GET') {
    const contactId = req.query.contact_id
    const list = (select: string, head = false) => db.from('warranties').select(select, { count: 'exact', head }).eq('user_id', caller.ownerId)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const out = (rows: unknown) => ((rows || []) as any[]).map(r => ({ ...r, state: warrantyState(r as { status: string; expires_on: string }, today) }))
    const soon = { today, soon_until: addDays(today, 30) }
    if (contactId !== undefined) {
      if (!isUuid(contactId)) return res.status(400).json({ error: 'Invalid contact_id' })
      if (!(await recordVisible(access, 'contact', contactId))) return res.status(404).json({ error: 'Contact not found', field: 'contact_id' })
      const { data, error, count } = await list(WARRANTY_COLUMNS).eq('contact_id', contactId).order('expires_on').order('id').limit(1000)
      if (error) return dbFail(res, 'warranties.list', error)
      return res.status(200).json({ warranties: out(data), total: count || 0, ...soon })
    }
    const { page, limit, from, to } = pageOf(req)
    const open = (select: string, head = false) => applyContactAccess(list(innerContact(select, access), head), access)
    let q = inState(open(WARRANTY_COLUMNS), String(req.query.filter || 'all'), today)
    const match = recordSearch(req.query.q)
    if (match) q = q.or(match)
    const [{ data, error, count }, counted] = await Promise.all([
      q.order('expires_on').order('id').range(from, to),
      page > 1 ? null : Promise.all(['all', 'active', 'expiring', 'expired', 'void'].map(async s => {
        const r = await inState(open('id', true), s, today)
        if (r.error) throw r.error
        return [s, r.count || 0] as const
      })).catch(e => { console.error('[warranties.counts]', e?.message || e); return null }),
    ])
    const past = totalPastEnd(error)
    if (error && past === null) return dbFail(res, 'warranties.list', error)
    return res.status(200).json({ warranties: out(data), total: past ?? (count || 0), page, limit, ...(counted ? { counts: Object.fromEntries(counted) } : {}), ...soon })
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
