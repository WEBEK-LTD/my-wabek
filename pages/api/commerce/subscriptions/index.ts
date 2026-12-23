// GET/POST /api/commerce/subscriptions — recurring orders of the account's customers.
// GET ?due_days=7: only those whose next order is in the next 7 days.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce } from '@/lib/commerce/access'
import { validateSubscription } from '@/lib/commerce/validate'
import { accountTz } from '@/lib/reports/server'
import { addDays, localDay } from '@/lib/reports/core/dates'
import { allow, body, isUuid, q, page, likeTerm, sendError } from '@/lib/commerce/api'
import { phoneSearch } from '@/lib/security'
import { ensureContact } from '@/lib/crm-qw/server'
import { CUSTOMER_NOT_OPEN, applyContactAccess, innerContact, newContactFields, recipientOutOfScope, recordAccess } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'POST'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const db = supabaseAdmin()
  try {
    const access = await recordAccess(c.user)
    if (req.method === 'GET') {
      const pg = page(req, 25)
      let query = applyContactAccess(db.from('commerce_subscriptions').select(innerContact('*', access), { count: 'exact' }).eq('user_id', c.ownerId), access)
      const status = q(req, 'status')
      if (['active', 'paused', 'cancelled'].includes(status)) query = query.eq('status', status)
      const dueDays = Number(q(req, 'due_days'))
      if (Number.isInteger(dueDays) && dueDays > 0) query = query.lte('next_run_on', addDays(localDay(Date.now(), await accountTz(db, c.ownerId)), Math.min(dueDays, 366)))
      const term = likeTerm(q(req, 'q'))
      if (term) query = query.or(`customer_name.ilike.%${term}%,customer_phone.ilike.%${phoneSearch(term) || term}%`)
      if (isUuid(q(req, 'contact_id'))) query = query.eq('contact_id', q(req, 'contact_id'))
      const { data: rows, count, error } = await query.order('next_run_on').range(pg.from, pg.to)
      if (error) throw error
      const data = rows as unknown as { items: unknown }[] | null
      const productIds = [...new Set((data || []).flatMap(s => (Array.isArray(s.items) ? s.items : []).map((i: any) => i.product_id)).filter(isUuid))]
      const { data: products } = productIds.length ? await db.from('commerce_products').select('id, name, price, currency, image_url').in('id', productIds) : { data: [] }
      return res.status(200).json({ subscriptions: data || [], products: products || [], total: count || 0, page: pg.page, limit: pg.limit })
    }
    const b = body(req)
    const v = validateSubscription(b, localDay(Date.now(), await accountTz(db, c.ownerId)))
    if (!v.ok) return res.status(400).json({ error: v.error, field: v.field, code: 'invalid' })
    const items = v.values.items as { product_id: string }[]
    const { data: owned } = await db.from('commerce_products').select('id').eq('user_id', c.ownerId).in('id', items.map(i => i.product_id))
    if ((owned || []).length !== new Set(items.map(i => i.product_id)).size) return res.status(400).json({ error: 'A product was not found', field: 'items', code: 'invalid' })
    let contactId = isUuid(b.contact_id) ? b.contact_id : null
    if (contactId) {
      const { data: own } = await db.from('contacts').select('id').eq('id', contactId).eq('user_id', c.ownerId).maybeSingle()
      if (!own) contactId = null
    }
    if (!contactId) {
      const { data: ct } = await db.from('contacts').select('id').eq('user_id', c.ownerId).in('phone', [v.values.customer_phone as string, `+${v.values.customer_phone}`]).limit(1)
      contactId = ct?.[0]?.id || null
    }
    // A recurring order belongs to whoever has the customer.
    if (await recipientOutOfScope(access, { contactId, phone: v.values.customer_phone })) return res.status(400).json(CUSTOMER_NOT_OPEN)
    if (!contactId && access.limited) contactId = await ensureContact(db, c.ownerId, v.values.customer_phone as string, v.values.customer_name as string | null, { ...newContactFields(access), source: 'manual' })
    const { data, error } = await db.from('commerce_subscriptions').insert({ ...v.values, user_id: c.ownerId, contact_id: contactId }).select('*').maybeSingle()
    if (error) throw error
    return res.status(201).json({ subscription: data })
  } catch (e) { return sendError(res, e, 'subscriptions') }
}
